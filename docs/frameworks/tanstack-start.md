# TanStack Start

This page is for TanStack Start for React on your own server, built with [Nitro](https://tanstack.com/start/latest/docs/framework/react/guide/hosting) for Node. If a platform such as Vercel runs your app, start with [its page](../setups/README.md) instead.

```sh
pnpm add hopwalk @hopwalk/adapter-node
```

Your settings get a file of their own, with a [middleware](https://tanstack.com/start/latest/docs/framework/react/guide/middleware) that hands the result to whoever names it. The example is for a load balancer. [Choose your setup](../setups/README.md) has the settings for yours:

```ts
// src/hopwalk.ts
import { type NodeRequestLike, nodeInput } from "@hopwalk/adapter-node";
import { createMiddleware } from "@tanstack/react-start";
import { Assurance, Hopwalk, ipRanges, proxy } from "hopwalk";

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

/** What Nitro adds to a request on Node. TanStack Start's types don't know it. */
type NitroRequest = Request & {
  readonly runtime: { readonly node: { readonly req: NodeRequestLike } };
};

export const withClient = createMiddleware().server(({ next, request }) => {
  const { req } = (request as NitroRequest).runtime.node;
  return next({ context: { client: hopwalk.resolve(nodeInput(req)) } });
});

const office = ipRanges(["198.51.100.0/24"]);

export const officeOnly = createMiddleware()
  .middleware([withClient])
  .server(({ next, context: { client } }) => {
    const visitor = client.clientWith({ minimumAssurance: Assurance.STRONG });
    if (visitor === undefined || !office.has(visitor.ip)) {
      console.warn(client.logFields());
      throw new Response("Forbidden", { status: 403 });
    }
    return next();
  });
```

A [server function](https://tanstack.com/start/latest/docs/framework/react/guide/server-functions) names `withClient` and has the visitor in its `context`, also when a page calls it while the server renders:

```tsx
// src/routes/index.tsx
import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { withClient } from "../hopwalk";

const who = createServerFn()
  .middleware([withClient])
  .handler(({ context }) => context.client.visitor?.ip ?? "unknown");

export const Route = createFileRoute("/")({
  loader: () => who(),
  component: () => <p>{Route.useLoaderData()}</p>,
});
```

A [server route](https://tanstack.com/start/latest/docs/framework/react/guide/server-routes) names it under `server`, as in `server: { middleware: [withClient], handlers: { ... } }`, and its handlers get the same `context`.

The build for Node also runs on Bun and Deno. With Nitro's own builds for these two, `runtime.node` isn't there, and the middleware fails.

A page that you [make while building](https://tanstack.com/start/latest/docs/framework/react/guide/static-prerendering) is the same for everyone, and can't know a visitor. The same goes for one that Nitro [stores](https://nitro.build/docs/cache#using-route-rules).

## Let only some addresses in

`officeOnly` in the first example is [a list of addresses](../guides/allow-or-block-addresses.md). Name it twice, on the page and on every function that gives out something from it:

```tsx
// src/routes/admin.tsx
import { createFileRoute, Outlet } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { officeOnly } from "../hopwalk";

const report = createServerFn()
  .middleware([officeOnly])
  .handler(() => "only for the office");

export const Route = createFileRoute("/admin")({
  server: { middleware: [officeOnly] },
  loader: () => report(),
  component: () => (
    <>
      <p>{Route.useLoaderData()}</p>
      <Outlet />
    </>
  ),
});
```

- On the page, it answers a stranger with a 403, for the pages inside this one as well. Without it there, a refused function ends the page with a 500.
- On the function, it protects the data. Each function has an address of its own, so a list on the page alone doesn't stop anyone from calling it.

To close the whole app, name it in `src/start.ts` instead:

```ts
// src/start.ts
import { createCsrfMiddleware, createStart } from "@tanstack/react-start";
import { officeOnly } from "./hopwalk";

const csrf = createCsrfMiddleware({ filter: ({ handlerType }) => handlerType === "serverFn" });

export const startInstance = createStart(() => ({ requestMiddleware: [csrf, officeOnly] }));
```

The other middleware there protects your functions from [requests of other sites](https://tanstack.com/start/latest/docs/framework/react/guide/middleware#csrf-middleware). TanStack Start adds it by itself only as long as you don't have this file.

Some things stay open in any case, because Nitro answers them before it asks your app:

- The files in `public/`, and every path that a [route rule](https://nitro.build/docs/routing#route-rules) with `proxy` passes on to another server. To close these, put the list into your load balancer.
- A page or a route that a rule with `cache` or `swr` stores. Everyone gets [the stored answer](../guides/allow-or-block-addresses.md#what-a-list-covers), so don't store what a list protects.
- [WebSockets](https://nitro.build/docs/websocket#upgrade), if you switched them on. Ask in the handler's `upgrade(request)`, with `hopwalk.resolve(nodeInput(request.runtime.node.req))`, and refuse a stranger with `throw new Response("Forbidden", { status: 403 })`.

## Where to go next

- [Limit requests](../guides/limit-requests.md) explains the key for a rate limit, here `context.client.rateLimitKey()`. Use it to limit logins too, and never the first address in `X-Forwarded-For`, which the visitor chooses.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
- [Call another service](../guides/call-another-service.md) passes the visitor's address on.
- [http or https](../guides/http-or-https.md) shows what your proxy has to send, so that `protocol` in the result is right.
