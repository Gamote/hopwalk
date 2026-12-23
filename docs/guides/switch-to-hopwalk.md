# Switch to hopwalk

This page is for an app that already gets the visitor's address from `trustProxy` in Fastify, `trust proxy` in Express or a package such as [`request-ip`](https://github.com/pbojinov/request-ip). You leave that in place at first, let hopwalk work out the address beside it, and switch when you understand every difference between the two.

## What your app gets today

In this table your proxy connects from `10.10.3.21` and adds the visitor's address to `X-Forwarded-For`. A visitor can write an address of their own into that header before the request reaches the proxy. Somebody who finds a way around the proxy can write the whole header.

| What you have                                    | An honest visitor    | A visitor who makes up an address | Somebody who goes around the proxy |
| ------------------------------------------------ | -------------------- | --------------------------------- | ---------------------------------- |
| `true`, in Fastify and Express                   | their address        | the made-up one                   | the made-up one                    |
| a number, in Express                             | their address        | their address                     | the made-up one                    |
| a number, in Fastify                             | your proxy's address | your proxy's address              | their address                      |
| a function that looks only at the number of hops | their address        | their address                     | the made-up one                    |
| a list of ranges, in Fastify and Express         | their address        | their address                     | their address                      |
| `request-ip`                                     | their address        | the made-up one                   | the made-up one                    |
| hopwalk                                          | their address        | their address                     | no visitor                         |

A number means that your framework counts proxies without checking who connects. Express [warns about that](https://expressjs.com/en/guide/behind-proxies/) when there are ways of different lengths to your app, and Fastify [no longer does it](https://fastify.dev/docs/latest/Reference/Server/#trustproxy), so there everybody gets your proxy's address. `request-ip` goes through [a list of headers](https://github.com/pbojinov/request-ip#how-it-works) and takes the first address it finds. It can't know which of them your proxy wrote.

What you have may be enough. A list that holds only the addresses of your own proxy does the same check as hopwalk, as long as no visitor connects from inside these ranges. And where nothing depends on the address, a made-up one does no harm.

## 1. Write your settings

Add hopwalk to your app:

```sh
pnpm add hopwalk @hopwalk/adapter-fastify
```

Your settings name each proxy, the nearest to your app first. [Choose your setup](../setups/README.md) has them for the most common ones, and this is a load balancer:

```ts
// hopwalk.ts
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "load-balancer",
      trust: ["10.10.0.0/16"],
      reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
export const hopwalkFastify = fastifyAdapter(hopwalk);
```

What you have today tells you part of it:

| What you have                              | What you write                                                                                                        |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `true` or `request-ip`                     | one entry for each proxy, once you have [found their addresses](../setups/README.md#find-the-addresses-of-your-proxy) |
| the number `2`                             | two entries, each with the addresses of its proxy                                                                     |
| `"loopback"`                               | `trust: specialRanges.loopback`                                                                                       |
| `"uniquelocal"`                            | the network that your proxy is in, because every other machine with a private address could make up addresses         |
| the ranges of a load balancer and of a CDN | two entries, such as `[loadBalancer, cloudflare({ trust: cloudflareRanges })]`                                        |

`trustProxy` and `trust proxy` also decide what `request.protocol` says. That is why `protocol` is in the settings above. Without it, your app takes every request for `http` after the switch, and a session package then sends no secure cookie. [http or https](http-or-https.md) shows what your proxy has to send. The packages for AWS load balancers, Azure Front Door and Cloudflare name the header themselves.

## 2. Compare the two

Register hopwalk and leave the old setting as it is. This hook writes a line whenever the two addresses differ:

```ts
import Fastify from "fastify";
import { ipNetwork } from "hopwalk";
import { hopwalkFastify } from "./hopwalk.js";

const app = Fastify({ logger: true, trustProxy: true }); // the setting that you have today
await app.register(hopwalkFastify);

app.addHook("onRequest", async (request) => {
  if (request.routeOptions.url === "/health") return; // a health check has no visitor
  const result = hopwalkFastify.resolve(request);
  const before = ipNetwork(request.ip, { ipv4: 32, ipv6: 128 });
  if (before !== result.visitor?.ip) {
    request.log.warn({ before, ...result.logFields() }, "hopwalk has another address");
  }
});

app.get("/", (request) => ({ ip: request.ip })); // still the old address
```

[`ipNetwork`](log-addresses.md) with these sizes keeps the whole address. It is only there because one IPv6 address can be written in several ways, and hopwalk always writes it the same way.

In Express, put the same lines into `app.use((req, res, next) => { ... })` after `app.use(hopwalkExpress)`, take `req.ip`, and call `next()` at the end. With `request-ip`, take `getClientIp(request.raw) ?? undefined` in place of `request.ip`.

`request.ip` and `req.ip` stay as they were, so nothing changes for your visitors yet. If your settings are wrong, you get a line for every request, so start where there is little traffic. hopwalk also warns once with [`FRAMEWORK_TRUSTS_EVERY_PROXY` or `FRAMEWORK_COUNTS_PROXIES`](troubleshooting.md#i-see-a-warning). That is about the old setting and stops when you remove it.

Look at each kind of line that you find. Say that `203.0.113.7` is an honest visitor:

| `before`      | In hopwalk's fields                                        | What happened                                                              |
| ------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| `192.0.2.1`   | `clientIp` is `203.0.113.7`, `fullyTrusted` is `true`      | A visitor made up `192.0.2.1`, and hopwalk is right                        |
| `10.10.3.21`  | `clientIp` is `203.0.113.7`, `fullyTrusted` is `true`      | The old setting gives everybody your proxy's address, and hopwalk is right |
| `203.0.113.7` | `NOT_TRUSTED`, and `clientIp` is an address of your own    | Your settings lack this proxy or one of its ranges                         |
| any address   | `NOT_TRUSTED`, and `clientIp` is an address you don't know | Somebody went around your proxy                                            |
| `10.10.3.21`  | `REPORT_MISSING`                                           | Your proxy sent no address, as in a health check                           |

Correct your settings until only lines are left that you can explain. [Troubleshooting](troubleshooting.md#i-get-no-address) helps with those that you can't.

## 3. Switch

Remove the old setting and the hook, and ask hopwalk wherever your code reads `request.ip`, `req.ip` or `req.clientIp`:

```ts
import Fastify from "fastify";
import { hopwalkFastify } from "./hopwalk.js";

const app = Fastify({ logger: true });
await app.register(hopwalkFastify);

app.get("/", (request) => {
  const { visitor } = hopwalkFastify.resolve(request);
  return { ip: visitor?.ip ?? "unknown" };
});
```

If many places need it, you can [put the address on the request](share-the-address.md#put-the-address-on-the-request).

Three things are different from now on:

- There can be no address. Somebody who goes around your proxy has no `visitor`, and neither do you when you open the app on your own computer without a proxy. Decide in each place [what happens then](README.md#how-strong-the-address-has-to-be), and never fall back to `request.ip`.
- `request.hostname` no longer comes from `X-Forwarded-Host`, which a visitor can often write. Let your proxy [pass on `Host`](../frameworks/fastify.md) if you use it.
- Other packages in your app may have used `request.ip` or the headers without you noticing, such as a rate limit, a log or an error tracker. [Limit requests](limit-requests.md) and [Give other tools the address](give-other-tools-the-address.md) show how to give them hopwalk's.
