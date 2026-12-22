# Koa

```sh
pnpm add hopwalk @hopwalk/adapter-koa
```

In Koa, the adapter is a middleware:

```ts
import Koa from "koa";
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { koaAdapter } from "@hopwalk/adapter-koa";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});
const hopwalkKoa = koaAdapter(hopwalk);

const app = new Koa();
app.use(hopwalkKoa); // before everything else

app.use((ctx) => {
  const { visitor } = hopwalkKoa.resolve(ctx);
  ctx.body = { ip: visitor?.ip ?? "unknown" };
});

app.listen(3000);
```

`visitor` is `undefined` when a check failed, or when hopwalk isn't as sure of the address as [`minimumAssurance`](../reference/settings.md#minimumassurance) asks for. So decide what your app does without an address.

## Register it first

Koa runs middlewares in the order in which you register them, and hopwalk belongs before all others. Node forgets a visitor's address once they disconnect, so the adapter saves it as soon as the request arrives. Behind a slow middleware it may already be gone.

Cookies are the other reason. When something asks for `ctx.cookies` for the first time, Koa decides whether the connection is secure, and keeps that for the whole request. [`koa-session`](https://github.com/koajs/session) with a store asks as soon as a request comes, for example. If it does so before hopwalk is there, Koa decides without it. Behind a proxy with the certificate, a secure cookie then ends in a 500. Koa keeps `ctx.URL` in the same way.

A middleware that comes before the adapter still gets the visitor, unless they left early, and hopwalk logs the warning `ADAPTER_REGISTERED_LATE` once.

## Leave `proxy` off

Don't use `ctx.ip`, and leave Koa's setting [`proxy`](https://github.com/koajs/koa/blob/master/docs/api/index.md#settings) off. With it, `ctx.ip` is the first address in `X-Forwarded-For`, which is whatever the visitor writes. With `maxIpsCount` it is another one, but somebody who goes around your proxy still chooses it. hopwalk warns you about both.

You don't need it for `https` either. Name the header of your proxy in your settings, as [http or https](../guides/http-or-https.md) shows. `ctx.protocol`, `ctx.secure`, `ctx.href` and secure cookies are then right. Koa makes one exception: when the first line of a request holds a whole address, `ctx.href` and `ctx.URL` are what the visitor wrote.

For the right host in them, let your proxy pass on `Host`, as with [`proxy_set_header Host $host;`](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header) in nginx.

## Let only some addresses in

`allowOnly` gives you a middleware for [a list of addresses](../guides/allow-or-block-addresses.md), and so does `allowAllExcept`. This app uses it with [`@koa/router`](https://github.com/koajs/router):

```ts
import Router from "@koa/router";
import Koa from "koa";
import { AccessRefusedError, Hopwalk, ipRanges, proxy } from "hopwalk";
import { koaAdapter } from "@hopwalk/adapter-koa";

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
const hopwalkKoa = koaAdapter(hopwalk);

const app = new Koa();
app.on("error", (error) => {
  if (error instanceof AccessRefusedError)
    console.warn(error.message, error.reason, error.clientIp);
  else app.onerror(error);
});
app.use(hopwalkKoa);

const router = new Router();
router.get("/admin", hopwalkKoa.allowOnly(["198.51.100.0/24"]), (ctx) => {
  ctx.body = "only for the office";
});
app.use(router.routes());

app.listen(3000);
```

Everybody else gets the status 403 and the word "Forbidden". Koa doesn't log that by itself. The listener for `error` writes down [the reason](../reference/codes.md#refused-requests) and the address, and leaves all other errors to Koa.

`router.use("/admin", hopwalkKoa.allowOnly([...]))` covers the routes under that path that come after it in the same router. So write it before them, and in every router that has such routes. To protect the whole app, write `app.use(hopwalkKoa.allowOnly([...]))` right after the adapter. Koa never sees the request that opens a WebSocket, so [ask the list there as well](../guides/allow-or-block-addresses.md#what-a-list-covers).

## Where to go next

- [Choose your setup](../setups/README.md) has the settings for what stands in front of your app.
- [Limit requests](../guides/limit-requests.md) explains the key for a rate limit. In [`koa-ratelimit`](https://github.com/koajs/ratelimit) it is `id: (ctx) => hopwalkKoa.resolve(ctx).rateLimitKey()`.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
- [Testing](../guides/testing.md) shows how to send your app requests like the ones from your proxy.
