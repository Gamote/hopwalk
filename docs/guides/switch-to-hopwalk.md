# Switch to hopwalk

hopwalk works out a visitor's address, and checks at each step that the request really comes from a proxy of yours. This page is for an app that already gets the address from `trustProxy` in Fastify, `trust proxy` in Express or a package such as [`request-ip`](https://github.com/pbojinov/request-ip). You leave that in place at first, let hopwalk work out the address beside it, and switch when you understand every difference between the two.

## What your app gets today

In this table your proxy connects from `10.10.3.21` and adds the visitor's address to `X-Forwarded-For`. A visitor can write an address of their own into that header before the request reaches the proxy. Somebody who finds a way around the proxy can write the whole header.

| What you have                            | An honest visitor    | A visitor who makes up an address | Somebody who goes around the proxy |
| ---------------------------------------- | -------------------- | --------------------------------- | ---------------------------------- |
| `true`, in Fastify and Express           | their address        | the made-up one                   | the made-up one                    |
| a number, in Express                     | their address        | their address                     | the made-up one                    |
| a number, in a current Fastify           | your proxy's address | your proxy's address              | their address                      |
| a function that only counts proxies      | their address        | their address                     | the made-up one                    |
| a list of ranges, in Fastify and Express | their address        | their address                     | their address                      |
| `request-ip`                             | their address        | the made-up one                   | the made-up one                    |
| hopwalk                                  | their address        | their address                     | no visitor                         |

A number means that your framework counts proxies without checking who connects. Express [warns about that](https://expressjs.com/en/guide/behind-proxies/) when there are ways of different lengths to your app, and a current Fastify [no longer does it](https://fastify.dev/docs/latest/Reference/Server/#trustproxy), so there everybody gets your proxy's address. An older one [counts as Express does](https://github.com/advisories/GHSA-3m5p-2c4r-xxw2). `request-ip` goes through [a list of headers](https://github.com/pbojinov/request-ip#how-it-works) and takes the first address it finds. It can't know which of them your proxy wrote.

What you have may be enough. A list that holds only the addresses of your own proxy does the same check as hopwalk, as long as no visitor connects from inside these ranges. And where nothing depends on the address, a made-up one does no harm.

## 1. Write your settings

Add hopwalk to your app:

```sh
pnpm add hopwalk @hopwalk/adapter-fastify @hopwalk/adapter-node
```

Your settings name each proxy, the nearest to your app first. [Choose your setup](../setups/README.md) has them for the most common ones, and this is a load balancer:

```ts
// hopwalk.ts
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import { Assurance, Hopwalk, proxy } from "hopwalk";

export const hopwalk = new Hopwalk({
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

`trust` holds the addresses that your proxy connects from, and `forwardedFor: 1` says that it adds one address to `X-Forwarded-For`. `Assurance.WEAK` accepts an address that another machine in these ranges could fake, and [How it works](../how-it-works.md#weak-and-strong) says when that is enough. In Express, install `@hopwalk/adapter-express` and write `expressAdapter` in place of `fastifyAdapter`.

What you have today tells you part of the settings:

| What you have                              | What you write                                                                                                        |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `"10.10.0.0/16"`, or a list with it        | `trust: ["10.10.0.0/16"]`                                                                                             |
| the ranges of a load balancer and of a CDN | two entries, such as `[loadBalancer, cloudflare({ trust: cloudflareRanges })]`                                        |
| `true` or `request-ip`                     | one entry for each proxy, once you have [found their addresses](../setups/README.md#find-the-addresses-of-your-proxy) |
| the number `2`                             | two entries, each with the addresses of its proxy                                                                     |
| `"loopback"`                               | `trust: specialRanges.loopback`                                                                                       |
| `"uniquelocal"`                            | the network that your proxy is in, because every other machine with a private address could make up addresses         |

`trustProxy` and `trust proxy` also decide what `request.protocol` says. That is why `protocol` is in the settings above. Without it, your app takes every request for `http` after the switch, and a session package then sends no secure cookie. [http or https](http-or-https.md) shows what your proxy has to send. The packages for AWS load balancers, Azure Front Door and Cloudflare name the header themselves.

## 2. Compare the two

Leave the old setting as it is, and don't register hopwalk's adapter yet. The adapter also answers `request.protocol`, so a mistake in your settings could keep your visitors from logging in. This hook asks hopwalk without the adapter and changes nothing. It writes a line whenever the two differ:

```ts
import { nodeInput } from "@hopwalk/adapter-node";
import Fastify from "fastify";
import { ipNetwork } from "hopwalk";
import { hopwalk } from "./hopwalk.js";

const app = Fastify({ logger: true, trustProxy: true }); // the setting that you have today

app.addHook("onRequest", async (request) => {
  if (request.routeOptions.url === "/health") return; // a health check has no visitor
  const result = hopwalk.resolve(nodeInput(request.raw));
  const before = ipNetwork(request.ip, { ipv4: 32, ipv6: 128 });
  const protocolBefore = request.protocol;
  if (before !== result.visitor?.ip || protocolBefore !== result.protocol) {
    const { protocol } = result;
    request.log.warn(
      { before, protocolBefore, protocol, ...result.logFields() },
      "hopwalk differs",
    );
  }
});

app.get("/", (request) => ({ ip: request.ip })); // still the old address
```

In Express it is a middleware in front of your routes:

```ts
import { nodeInput } from "@hopwalk/adapter-node";
import express from "express";
import { ipNetwork } from "hopwalk";
import { hopwalk } from "./hopwalk.js";

const app = express();
app.set("trust proxy", true); // the setting that you have today

app.use((req, _res, next) => {
  if (req.path !== "/health") {
    const result = hopwalk.resolve(nodeInput(req));
    const before = ipNetwork(req.ip, { ipv4: 32, ipv6: 128 });
    const protocolBefore = req.protocol;
    if (before !== result.visitor?.ip || protocolBefore !== result.protocol) {
      const { protocol } = result;
      console.warn({ before, protocolBefore, protocol, ...result.logFields() });
    }
  }
  next();
});

app.get("/", (req, res) => res.json({ ip: req.ip })); // still the old address
```

[`ipNetwork`](log-addresses.md) with these sizes keeps the whole address. It is only there because one IPv6 address can be written in several ways, and hopwalk always writes it the same way. With `request-ip`, take `getClientIp(request.raw) ?? undefined` in place of `request.ip` in Fastify, and `getClientIp(req) ?? undefined` in Express.

If your settings are wrong, or the old setting gives everybody your proxy's address, you get a line for every request. So start where there is little traffic.

Look at each kind of line that you find. In this table, `203.0.113.7` is an honest visitor:

| `before`               | In hopwalk's fields                                                     | What happened                                                              |
| ---------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `192.0.2.1`            | `clientIp` is `203.0.113.7`, `fullyTrusted` is `true`                   | A visitor made up `192.0.2.1`, and hopwalk is right                        |
| `10.10.3.21`           | `clientIp` is `203.0.113.7`, `fullyTrusted` is `true`                   | The old setting gives everybody your proxy's address, and hopwalk is right |
| `203.0.113.7`          | `clientIp` is an address of your CDN, `fullyTrusted` is `true`          | Your CDN is missing from your settings                                     |
| `203.0.113.7`          | `stoppedAt` says `NOT_TRUSTED`, `clientIp` is an address of your own    | Your settings lack this proxy or one of its ranges                         |
| any address            | `stoppedAt` says `NOT_TRUSTED`, `clientIp` is an address you don't know | Somebody went around your proxy, or a range of your CDN is missing         |
| `10.10.3.21`           | `stoppedAt` says `REPORT_MISSING`                                       | Your proxy sent no address, as in a health check                           |
| the same as `clientIp` | `protocol` is missing, or isn't what `protocolBefore` says              | Your settings don't name the header, or your proxy doesn't send it         |

`fullyTrusted` says that the request came the way your settings describe, and not that the settings are complete. Visitors seldom make up an address. If you get the same kind of line for most requests, look for the mistake in your settings first, and find out whose address `clientIp` is.

Correct your settings until only lines are left that you can explain. [Troubleshooting](troubleshooting.md#i-get-no-address) helps with those that you can't.

## 3. Switch

These three steps belong together, so put them into one release:

1. Register hopwalk's adapter, and ask it wherever your code reads `request.ip`, `req.ip` or `req.clientIp`.
2. Give hopwalk's address to every package that uses `request.ip` or the headers. A rate limit without a key of its own, for example, would count all your visitors as one after the switch. [Limit requests](limit-requests.md) and [Give other tools the address](give-other-tools-the-address.md) show how.
3. Remove the old setting and the hook.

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

[The page for Express](../frameworks/express.md) has the same for Express. If many places need the address, you can [put it on the request](share-the-address.md#put-the-address-on-the-request).

Two things are different from now on:

- There can be no address. Somebody who goes around your proxy has no `visitor`, so decide in each place [what happens then](README.md#how-strong-the-address-has-to-be), and never fall back to `request.ip`. You have none on your own computer either, unless you [leave the proxies out there](../setups/README.md#different-settings-for-each-environment).
- `request.hostname` no longer comes from `X-Forwarded-Host`, which a visitor can often write. If you use it, let your proxy pass on `Host`, or ask hopwalk for [`host`](host-name.md), which is one of the names that you list. For a proxy that changes `Host`, the settings [say where it writes the visitor's](host-name.md#when-your-proxy-changes-host).
