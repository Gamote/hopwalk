# Fastify

```sh
pnpm add hopwalk @hopwalk/adapter-fastify
```

Register the adapter on the root instance, before your own hooks and routes. Then call its `resolve` with the request, in a route or in a hook:

```ts
import Fastify from "fastify";
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});
const hopwalkFastify = fastifyAdapter(hopwalk);

const app = Fastify();
await app.register(hopwalkFastify);

app.get("/", (request) => {
  const { visitor } = hopwalkFastify.resolve(request);
  return { ip: visitor?.ip ?? "unknown" };
});

await app.listen({ port: 3000 });
```

`visitor` is `undefined` when a check failed, or when hopwalk isn't as sure of the address as [`minimumAssurance`](../reference/settings.md#minimumassurance) asks for. So decide what your route does without an address.

Registering and resolving are separate steps, because they happen at different moments. The adapter saves how each request arrived as soon as it arrives, since Node forgets a visitor's address once they disconnect. `resolve` works out the address of one request from what was saved. A route that never asks costs almost nothing, and one that asks twice gets the same result without doing the work again.

One registration covers the routes of every plugin.

A result holds [more than the visitor](../reference/result.md), such as the fields for a log:

```ts
import Fastify from "fastify";
import { Hopwalk } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

const hopwalk = new Hopwalk(); // with your own settings
const hopwalkFastify = fastifyAdapter(hopwalk);

const app = Fastify({ logger: true });
await app.register(hopwalkFastify);

app.addHook("onRequest", async (request) => {
  if (request.routeOptions.url === "/health") return; // a health check has no visitor
  request.log.info(hopwalkFastify.resolve(request).logFields());
});
```

Fastify calls a log serializer, and a [`frameworkErrors`](https://fastify.dev/docs/latest/Reference/Server/#frameworkerrors) handler for a URL it can't read, before any hook runs. `resolve` gives you the right address there too, but hopwalk logs the warning `ADAPTER_REGISTERED_LATE` once. You can ignore it if your adapter is in the right place.

Don't use `request.ip`, and leave Fastify's own [`trustProxy`](https://fastify.dev/docs/latest/Reference/Server/#trustproxy) off. If `trustProxy` trusts every proxy, `request.ip` is whatever the visitor writes. If it is a number, `request.ip` is your proxy's address, since Fastify [no longer counts proxies](https://github.com/advisories/GHSA-3m5p-2c4r-xxw2). hopwalk warns you about both. If your app uses `trustProxy` today, [Switch to hopwalk](../guides/switch-to-hopwalk.md) shows how to replace it step by step.

You don't need `trustProxy` for `request.protocol`, because [hopwalk answers that](../guides/http-or-https.md). If your app has several names, list them in the settings and ask hopwalk for [`host`](../guides/host-name.md), which is one of them or `undefined`. For the right `request.hostname`, let your proxy pass on `Host`, as with [`proxy_set_header Host $host;`](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header) in nginx. With `trustProxy` on, visitors could choose the hostname themselves, because nginx also passes on the `X-Forwarded-Host` that they send.
