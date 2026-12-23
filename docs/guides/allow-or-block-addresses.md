# Allow or block addresses

## Let only some addresses in

Here only the office may open `/admin`:

```ts
import Fastify from "fastify";
import { Hopwalk, ipRanges, proxy } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "load-balancer",
      trust: ipRanges(["10.10.0.0/16"], {
        exclusive: "the firewall lets only the load balancer in",
      }),
      reads: { forwardedFor: 1 },
      edge: true,
    }),
  ],
});
const hopwalkFastify = fastifyAdapter(hopwalk);
const officeOnly = hopwalkFastify.allowOnly(["198.51.100.0/24", "2001:db8:1::/48"]);

const app = Fastify({ logger: true });
await app.register(hopwalkFastify);

app.get("/", (request) => {
  const { visitor } = hopwalkFastify.resolve(request);
  return `hello ${visitor?.ip ?? "stranger"}`;
});
app.get("/admin", { onRequest: officeOnly }, () => "only for the office");
```

Everybody else gets the status 403 and the word "Forbidden". Your log gets an `AccessRefusedError` with [the reason](../reference/codes.md#refused-requests) and the address, so you can tell a stranger from a mistake in your settings. To protect the whole app, write `app.addHook("onRequest", officeOnly)` instead. A list on a single route can leave out more than you expect, so read [what a list covers](#what-a-list-covers) before you rely on one.

In Express, `allowOnly` gives you a middleware. Put it before the routes that it protects, as in `app.use("/admin", hopwalkExpress.allowOnly(["198.51.100.0/24"]))`, because Express goes through them in order. Outside production, Express also shows the reason to the visitor. In Hono and Koa it is a middleware as well. In Hono, `app.use("/admin", ...)` covers only that one path, so write `/admin/*` there. The pages for [Hono](../frameworks/hono.md#let-only-some-addresses-in) and [Koa](../frameworks/koa.md#let-only-some-addresses-in) show how to log the reason.

`allowOnly` lets in only a `STRONG` address, whatever `minimumAssurance` in your settings says, because somebody may have made up a `WEAK` one. If your settings can't give a `STRONG` address, your app doesn't start, and the error names the proxies that are the cause. You can then [make their addresses `STRONG`](../reference/settings.md#what-trust-takes). If the list protects nothing important, you can also accept the risk and write `allowOnly(list, { minimumAssurance: Assurance.WEAK })`.

Two mistakes with a proxy can open such a list to the wrong people, and hopwalk can't always see them:

- You forgot a proxy in your settings, so every visitor seems to have its private address. `edge: true` on the outermost proxy [refuses that address](../how-it-works.md#a-proxy-missing-from-your-settings).
- The proxy passes on the header that the visitor sent. [One request with a made-up address](testing.md#after-you-deploy) shows whether yours does.

### Without an adapter

Where there is no adapter, as on AWS Lambda, ask for the visitor with `clientWith({ minimumAssurance: Assurance.STRONG })`. Refuse the request when there is none, or when the address isn't in [your set](../reference/settings.md#ipranges).

## Keep some addresses out

`allowAllExcept` works the other way round. It refuses the addresses in the list, and also every request without a visitor. Otherwise somebody you blocked could get in by going around your proxy.

A health check has no visitor either, so keep its route out of reach of the list. In Fastify, a hook inside `register` counts only for the routes in there:

```ts
import Fastify from "fastify";
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "load-balancer",
      trust: ["10.10.0.0/16"],
      reads: { forwardedFor: 1 },
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
const hopwalkFastify = fastifyAdapter(hopwalk);

const app = Fastify({ logger: true });
await app.register(hopwalkFastify);

app.get("/health", () => "ok");
await app.register(async (site) => {
  site.addHook("onRequest", hopwalkFastify.allowAllExcept(["203.0.113.0/24"]));
  site.get("/", (request) => {
    const { visitor } = hopwalkFastify.resolve(request);
    return `hello ${visitor?.ip ?? "stranger"}`;
  });
});
```

In Express, put the health route before `app.use(hopwalkExpress.allowAllExcept(["203.0.113.0/24"]))`.

A `WEAK` address is enough to refuse somebody. Behind a CDN, though, someone with an account there may be able to choose an address that isn't in your list, as with [a rate limit](limit-requests.md).

When a visitor connects to your app directly and their IPv4 address arrives inside an IPv6 one, as in `64:ff9b::203.0.113.7`, it counts as that IPv4 address in both lists. hopwalk doesn't take such an address from a proxy.

## What a list covers

A list protects the paths that it stands in front of, and nothing else. What you want to protect often has more paths than the one in the browser. So put the list on the whole app and on its WebSockets, or on the very function that gives out the data. People often forget these:

- WebSockets in Express and Koa. Neither sees the request that opens one, so `app.use` can't refuse it. Ask where the connection opens, as the pages on [`ws`](../frameworks/ws.md#let-only-some-addresses-in) and [Socket.IO](../frameworks/socket-io.md#let-only-some-addresses-in) show. In Fastify, [`@fastify/websocket`](https://github.com/fastify/fastify-websocket#using-hooks) sends that request through your hooks, so a list in `onRequest` covers it.
- WebSockets in [Nuxt](../frameworks/nuxt.md#let-only-some-addresses-in), [TanStack Start](../frameworks/tanstack-start.md#let-only-some-addresses-in), [SolidStart](../frameworks/solidstart.md#let-only-some-addresses-in) and Nitro 2. A list for the whole app leaves them open. Ask in the `upgrade` function of the handler, as [the page on Nitro](../frameworks/h3-and-nitro.md#websockets) shows.
- Other spellings of a path. `/ADMIN` and `/%61dmin` can lead to the same page as `/admin`. Your framework knows which ones do, so put the list on the route itself where you can, and don't compare the path yourself. A list on a path is weaker. In Express, `/%61dmin/things` gets past `app.use("/admin", ...)`, and a route such as `/:section/things` then answers it as `admin`.
- Several calls in one request. [tRPC](../frameworks/trpc.md#let-only-some-addresses-in) answers `/trpc/ip,report` as well, which a list on `/trpc/report` doesn't cover.
- Files. What serves them reads the path in its own way, after the list has compared it. With a list in `app.use("/admin", ...)` in front of `express.static("public")`, a stranger still gets `public/admin/plan.txt`, under `/%61dmin/plan.txt` for example. Put the list on the whole app. Or give these files a folder of their own that is served only behind the list, as in `app.use("/admin", officeOnly, express.static("admin-files"))`. In Koa, that is a small app with the list and [`koa-static`](https://github.com/koajs/static), which [`koa-mount`](https://github.com/koajs/mount) puts on `/admin`.
- The data of a page. With a list in `app.use("/admin", ...)`, [React Router](../frameworks/react-router.md#let-only-some-addresses-in) still gives everybody the same data under `/admin.data`.
- Functions that a page calls. In [TanStack Start](../frameworks/tanstack-start.md#let-only-some-addresses-in), [SolidStart](../frameworks/solidstart.md#let-only-some-addresses-in), [SvelteKit](../frameworks/sveltekit.md#let-only-some-addresses-in) and [Astro](../frameworks/astro.md#let-only-some-addresses-in), such a function answers under a path other than the page's. A list on the page refuses a stranger, and the function still answers them.

An answer that is stored needs care as well. If your server keeps the answers of a route, the list has to stand in front of that store. Behind it, the list is asked only until the first allowed visitor comes, and after that everybody gets the stored answer. In h3, a list in an `app.use` behind the route rules isn't asked at all for a stored page, not even the first time. In Nitro, a list on the route stands behind `routeRules` with `cache`, and one in `server/middleware/` in front of it. In Astro, the store comes before the middleware, so don't store what a list protects. A CDN can store an answer too, so send [`Cache-Control: private`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control#private) with everything that a list protects.

To check it, ask for each of these paths from an address that isn't in your list, once before and once after an allowed visitor.

## A list that changes while your app runs

These lists stay as they are while your app runs, apart from a [CDN's list that you replace](keep-a-list-up-to-date.md). If your app decides itself whom to block, keep the addresses in a `Set` and ask it in a hook of your own. The adapter has [a file of its own](share-the-address.md#routes-in-several-files) here:

```ts
// hopwalk.ts
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

export const hopwalkFastify = fastifyAdapter(hopwalk);
```

The hook imports it from there:

```ts
import type { FastifyReply, FastifyRequest } from "fastify";
import { ipNetwork } from "hopwalk";
import { hopwalkFastify } from "./hopwalk.js";

const sizes = { ipv4: 32, ipv6: 64 };
const blocked = new Set<string | undefined>();

export function block(ip: string) {
  blocked.add(ipNetwork(ip, sizes));
}

export async function notBlocked(request: FastifyRequest, reply: FastifyReply) {
  const { visitor } = hopwalkFastify.resolve(request);
  if (visitor === undefined || blocked.has(ipNetwork(visitor.ip, sizes))) {
    return reply.code(403).send({ error: "Forbidden" });
  }
}
```

`ipNetwork` makes one entry out of all the IPv6 addresses that [one visitor can use](limit-requests.md). Take the addresses that you block from `visitor`, and never from a log.
