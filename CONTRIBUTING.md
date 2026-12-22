# Contributing

Found a bug, or is your setup missing? Open an issue. Include what `hopwalk.describeSettings()` and `result.explain()` print, with your real addresses replaced.

If it lets someone fake an address, please report it [in private](SECURITY.md) instead.

## Set up

You need [Node](https://nodejs.org), in the version of `.nvmrc`, and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm check
```

`pnpm check` runs everything: types, format, tests, the examples in the documentation, and the built packages. A change is ready when it passes.

While you work, `pnpm test` runs the tests and `pnpm format` fixes the format. [AGENTS.md](AGENTS.md) lists the other commands. If you change the Hono adapter, also run `pnpm test:runtimes`. It needs [Bun](https://bun.com) and [Deno](https://deno.com), so `pnpm check` leaves it out, and GitHub runs it for every pull request.

## Find your way

| Folder                | What is in it                                        |
| --------------------- | ---------------------------------------------------- |
| `packages/hopwalk/`   | The core, which needs no other package               |
| `packages/adapter-*/` | One package per framework or platform                |
| `packages/proxy-*/`   | One package per vendor                               |
| `packages/ranges-*/`  | The address lists that vendors publish               |
| `packages/tests/`     | Tests that use several packages. It isn't published. |
| `docs/`               | The documentation of all packages                    |

A test of one file is next to that file.

## Make a change

Please keep a pull request to one thing, and add a test for it. For a bug, write the test first and see it fail. If your change is about a way to fake an address, the test should show that hopwalk refuses it, like the ones in `packages/tests/test/deployments.test.ts`.

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/), with the package as the scope: `fix(adapter-fastify): …`, or `core` for `packages/hopwalk/`.

If your change affects a published package, run `pnpm change` and commit the file it writes. It asks which packages you changed and for a sentence about it, which ends up in their changelog.

When you change something that people see, change its page in `docs/` too, and link to the vendor's own page for anything you say about a vendor. `pnpm check` compiles every `ts` example, and fails when a code is missing from [Codes](docs/reference/codes.md).

The packages depend on nothing but each other, and we would like to keep it that way. An adapter may ask for the framework that it is made for, as a peer dependency, when it can't work without it.

## Update an address list

Each `packages/ranges-*` folder holds a copy of a list that a vendor publishes:

| Vendor           | Where the list comes from                                                                                                        |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare       | [IPv4](https://www.cloudflare.com/ips-v4) and [IPv6](https://www.cloudflare.com/ips-v6)                                          |
| CloudFront       | [AWS's list](https://ip-ranges.amazonaws.com/ip-ranges.json), where the `service` is `CLOUDFRONT_ORIGIN_FACING`                  |
| Fastly           | [Fastly's list](https://api.fastly.com/public-ip-list)                                                                           |
| Azure Front Door | [Microsoft's list](https://www.microsoft.com/en-us/download/details.aspx?id=56519), where the `name` is `AzureFrontDoor.Backend` |

Every Monday a workflow compares them. When a list changed, it opens a pull request with the new one. It fails when a list can't be read, or when the new one has less than three quarters as many ranges or covers less than three quarters of the addresses, because it was probably cut off. It never merges or releases anything. The checks of its pull request wait until you click [Approve workflows to run](https://docs.github.com/en/actions/concepts/security/github_token). Compare the new ranges with the vendor's page before you merge, because apps will believe whoever connects from them.

To do the same by hand, run `node scripts/check-ranges.ts`, which says what changed, and then `node scripts/check-ranges.ts --write`. It updates the package with its date and its test, and writes the change note. If it refuses a list that is right after all, change these files yourself.
