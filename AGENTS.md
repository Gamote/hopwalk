# Working on hopwalk

hopwalk works out a request's client address behind proxies and CDNs. Each folder in `packages/` is a package of its own; `packages/tests` holds the tests that use several and is never published.

## Setup

```
nvm use        Node 26, per .nvmrc
pnpm install
```

## Commands

```
Before you finish
  pnpm check                   everything marked * below, plus the docs and the built packages

Tests
  pnpm test *                  every test
  pnpm test:changed            only the tests your change affects
  pnpm test:runtimes           the Hono adapter on Bun and Deno, which both have to be installed
  pnpm test:coverage [since]   the lines no test runs, in the files changed since a commit or branch
  pnpm test:mutation <file>    the small mistakes in a file that no test notices

Code
  pnpm typecheck *             the types
  pnpm format                  fixes formatting and simple lint problems
  pnpm format:check *          the same check, without changing anything
```

A change is ready when `pnpm check` passes.
