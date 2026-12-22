# h3 and Nitro

[h3](https://h3.dev) is a small framework for servers, and [Nitro](https://nitro.build) builds on it. This page is for both on Node. For Nuxt, which builds on Nitro, there is [a page of its own](nuxt.md).

```sh
pnpm add hopwalk @hopwalk/adapter-node
```

An event of h3 holds Node's own request, so `nodeInput` reads it:

```ts
import { nodeInput } from "@hopwalk/adapter-node";
import { H3, serve } from "h3";
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

const app = new H3();
app.get("/", (event) => {
  const { visitor } = hopwalk.resolve(nodeInput(event.runtime!.node!.req!));
  return visitor?.ip ?? "unknown";
});
serve(app, { port: 3000 });
```

`visitor` is `undefined` when a check failed, or when hopwalk isn't as sure of the address as [`minimumAssurance`](../reference/settings.md#minimumassurance) asks for. So decide what your route does without an address.

Don't use `getRequestIP(event, { xForwardedFor: true })`. It gives you [the first address in the header](https://h3.dev/utils/request), which the visitor can make up.

## In Nitro

Give your settings a file of their own, together with the list for [the next section](#let-only-some-addresses-in) if you need one:

```ts
// server/utils/visitor.ts
import { nodeInput } from "@hopwalk/adapter-node";
import { Assurance, Hopwalk, ipRanges, proxy } from "hopwalk";
import { type H3Event, HTTPError } from "nitro/h3";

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
const office = ipRanges(["198.51.100.0/24"]);

/** The result for this request. */
export function resolveRequest(event: H3Event) {
  return hopwalk.resolve(nodeInput(event.runtime!.node!.req!));
}

/** Refuses everybody who isn't in the list. */
export function officeOnly(event: H3Event) {
  const result = resolveRequest(event);
  const visitor = result.clientWith({ minimumAssurance: Assurance.STRONG });
  if (visitor === undefined || !office.has(visitor.ip)) {
    console.warn(result.logFields());
    throw new HTTPError({ status: 403, message: "Forbidden" });
  }
}
```

```ts
// server/routes/index.ts
import { defineHandler } from "nitro/h3";
import { resolveRequest } from "../utils/visitor";

export default defineHandler((event) => resolveRequest(event).visitor?.ip ?? "unknown");
```

When your own code calls a route inside the app, with `serverFetch("/...")`, nobody connects, and there is no request of Node's to ask. So find out who the visitor is in the route that they called, and pass the address on.

Nitro 2, the package `nitropack`, has h3 1 inside. There the imports come from `h3`, the request is `event.node.req`, and `createError` takes the place of `new HTTPError`. Ask before the first `await`, because Node forgets the address once the visitor disconnects. In its development server nobody has a `visitor`.

## Let only some addresses in

[A list of addresses](../guides/allow-or-block-addresses.md) goes on the route that it protects. In h3 that is `app.get("/admin", handler, { middleware: [officeOnly] })`, and in Nitro:

```ts
// server/routes/admin.ts
import { defineHandler } from "nitro/h3";
import { officeOnly } from "../utils/visitor";

export default defineHandler({
  middleware: [officeOnly],
  handler: () => "only for the office",
});
```

In Nitro 2, `onRequest: officeOnly` takes the place of `middleware`.

To protect the whole app, write `app.use(officeOnly)` in h3. In Nitro, a file in [`server/middleware/`](https://nitro.build/docs/routing#middleware) does it:

```ts
// server/middleware/office.ts
import { defineHandler } from "nitro/h3";
import { officeOnly } from "../utils/visitor";

export default defineHandler((event) => officeOnly(event));
```

This covers WebSockets too. To protect only one of them, put the list on its route in h3, as above, and register [the plugin](https://h3.dev/guide/advanced/websocket) as `ws({})`. In Nitro, ask in the handler's [`upgrade(request)`](https://nitro.build/docs/websocket#upgrade), with `hopwalk.resolve(nodeInput(request.runtime.node.req))`, and refuse a stranger with `throw new Response("Forbidden", { status: 403 })`.

In Nitro 2, the list for the whole app leaves WebSockets open, and `upgrade(request)` has only the headers. So your proxy has to prove itself with a secret there, as on [the page for Nuxt](nuxt.md).

Nitro answers some requests before it asks a list:

- The files in `public/`, and every path that a [route rule](https://nitro.build/docs/routing#route-rules) with `proxy` passes on to another server. They stay open even with a list for the whole app. To close them too, put the list into your proxy.
- A route that Nitro [caches](https://nitro.build/docs/cache), when the list is on the route. Everyone gets [the stored answer](../guides/allow-or-block-addresses.md#what-a-list-covers). A list for the whole app is asked before the cache.

## Where to go next

- [Choose your setup](../setups/README.md) has the settings for what stands in front of your app.
- [Limit requests](../guides/limit-requests.md) explains the key for a rate limit.
- [http or https](../guides/http-or-https.md) is for a proxy with the certificate.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
