# Call another service

## A frontend server that calls your API

Some requests to an API don't come from a visitor but from a server of yours, such as the one that renders your pages. Which settings the API needs depends on whose address it wants.

If it wants the visitor's, the frontend server is one more proxy:

```ts
import { Hopwalk, ipRanges, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "frontend",
      trust: ipRanges(["10.0.0.7"], {
        exclusive: "only the frontend server has this address",
      }),
      reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
    }),
  ],
});
```

The address is `STRONG` because of `exclusive`. With `trust: ["10.0.0.7"]` it is `WEAK`, and you need `minimumAssurance: Assurance.WEAK` to get it.

The frontend server finds out who its visitor is with settings of its own. `headersForNextService()` then gives you the headers for the API, with the visitor's address and whether they used `http` or `https`. If its settings have [`hosts`](host-name.md), the name that they asked for goes along in `X-Forwarded-Host`:

```ts
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import Fastify from "fastify";
import { Hopwalk } from "hopwalk";

const hopwalk = new Hopwalk(); // with the proxies in front of the frontend server
const hopwalkFastify = fastifyAdapter(hopwalk);

const app = Fastify();
await app.register(hopwalkFastify);

app.get("/", async (request) => {
  const headers = hopwalkFastify.resolve(request).headersForNextService();
  const answer = await fetch("http://api.internal:4000/", { headers });
  return answer.json();
});

await app.listen({ port: 3000 });
```

Never pass on the header that came in. A visitor can write it, and the API would take whatever address they made up. Use these headers only for services of your own, because anyone else would learn your visitor's address.

The address is that of the `visitor`, and without one the API gets none. The API can't see how sure the frontend server was. So give `minimumAssurance` on the frontend server the strength that the API needs, which is `STRONG` when you leave it out as here. If you write `WEAK` there, take the address for `WEAK` in the API too, by leaving `exclusive` out.

If the calls go through a load balancer in front of the API, the frontend server comes after it in the list, with `required: false`. Visitors who call the API directly are then found as well.

When the frontend server calls for itself, as in a scheduled job, there is no visitor. It sends no `X-Forwarded-For`, so the API finds none either, and hopwalk reports `REPORT_MISSING`. If the frontend server connects straight to the API, you can keep that out of your alerts: give those calls a `User-Agent` of their own and name it in [`healthCheck`](../reference/settings.md#healthcheck). Behind a load balancer that isn't possible, because `healthCheck` works only for the first proxy. Leave `REPORT_MISSING` from the frontend server out of your alerts there.

If the API wants the address of the frontend server itself, as for an allow-list, leave the server out of `proxies` and let it send no `X-Forwarded-For` at all. With the header, it looks like [a proxy missing from your settings](../how-it-works.md#a-proxy-missing-from-your-settings), and its address is only `WEAK`.

## Pass a whole request on

An app that hands requests on to another service is a proxy itself, and the service behind it needs the settings above. Give `headersForNextService` the headers of the request. It takes out `Connection`, those that say who the visitor is, whoever wrote them, and those that your settings read, with the secrets of [`secretHeader`](../reference/settings.md#secretheader). The rest stays as it is. In Fastify, [`@fastify/http-proxy`](https://github.com/fastify/fastify-http-proxy) has a place for it:

```sh
pnpm add @fastify/http-proxy
```

```ts
import httpProxy from "@fastify/http-proxy";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import Fastify from "fastify";
import { Hopwalk } from "hopwalk";

const hopwalkFastify = fastifyAdapter(new Hopwalk()); // with your own settings

const app = Fastify();
await app.register(hopwalkFastify);
await app.register(httpProxy, {
  upstream: "http://reports.internal:3000",
  prefix: "/reports",
  replyOptions: {
    rewriteRequestHeaders: (request, headers) =>
      hopwalkFastify.resolve(request).headersForNextService(headers),
  },
});
```

For WebSockets the package asks [another function](https://github.com/fastify/fastify-http-proxy#wsclientoptions), `rewriteRequestHeaders` in `wsClientOptions`, and sends only the cookie until you write one. Let it return `hopwalkFastify.resolve(request).headersForNextService({ cookie: request.headers.cookie })`. The request is its second argument.

In Express, [`http-proxy-middleware`](https://github.com/chimurai/http-proxy-middleware) has already copied the visitor's headers when it calls your code. So first take away what `headersForNextService` leaves out:

```sh
pnpm add http-proxy-middleware
```

```ts
import { expressAdapter } from "@hopwalk/adapter-express";
import express from "express";
import { Hopwalk } from "hopwalk";
import { createProxyMiddleware } from "http-proxy-middleware";

const hopwalkExpress = expressAdapter(new Hopwalk()); // with your own settings

const app = express();
app.use(hopwalkExpress);
app.use(
  "/reports",
  createProxyMiddleware<express.Request>({
    target: "http://reports.internal:3000",
    on: {
      proxyReq: (outgoing, req) => {
        const result = hopwalkExpress.resolve(req);
        const kept = result.headersForNextService(req.headers);
        for (const name of Object.keys(req.headers)) {
          if (!(name in kept)) outgoing.removeHeader(name);
        }
        for (const [name, value] of Object.entries(result.headersForNextService())) {
          outgoing.setHeader(name, value);
        }
      },
    },
  }),
);
```

For WebSockets, which you turn on with `ws: true`, the package calls `proxyReqWs` in place of `proxyReq`, with the same two arguments. Give it the same function, but let it end with `outgoing.setHeader("connection", "Upgrade")`, because a WebSocket can't start without that header. If you leave `proxyReqWs` out, the next service gets every address that the visitor made up. These requests never reach `app.use`, so hopwalk warns once with `ADAPTER_REGISTERED_LATE`, which you can ignore here.

[The reference](../reference/result.md#headersfornextservice) says which headers go and which stay. A secret that your own [`credential`](../reference/settings.md#credential) checks stays, for example.
