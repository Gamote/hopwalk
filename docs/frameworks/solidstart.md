# SolidStart

This page is for [SolidStart 2](https://v1.solidjs.com/solid-start/v2), which [runs on Solid 1](https://docs.solidjs.com/migration/from-solid-start). It is for your own server, built with [Nitro](https://nitro.build/deploy) for Node. If a platform such as Vercel runs your app, start with [its page](../setups/README.md) instead.

```sh
pnpm add hopwalk @hopwalk/adapter-node
```

Your settings get a file of their own, with a function that finds the request by itself. The example is for a load balancer. [Choose your setup](../setups/README.md) has the settings for yours:

```ts
// src/lib/visitor.ts
import { nodeInput } from "@hopwalk/adapter-node";
import { Assurance, Hopwalk, ipRanges, proxy } from "hopwalk";
import { getRequestEvent } from "solid-js/web";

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

/** The result for the request that the server is answering. */
export function resolveRequest() {
  const request = getRequestEvent()?.nativeEvent.node?.req;
  if (request === undefined) throw new Error("No request from Node here");
  return hopwalk.resolve(nodeInput(request));
}

const office = ipRanges(["198.51.100.0/24"]);

/** The answer for everyone outside the office, and nothing for the office. */
export function refuseStrangers(): Response | undefined {
  const result = resolveRequest();
  const visitor = result.clientWith({ minimumAssurance: Assurance.STRONG });
  if (visitor !== undefined && office.has(visitor.ip)) return undefined;
  console.warn(result.logFields());
  return new Response("Forbidden", { status: 403 });
}
```

An [API route](https://v1.solidjs.com/solid-start/v2/building-your-application/api-routes) asks it like this:

```ts
// src/routes/ip.ts
import { resolveRequest } from "../lib/visitor";

export function GET() {
  return Response.json({ ip: resolveRequest().visitor?.ip ?? "unknown" });
}
```

Call it in the same way in a [server function](https://v1.solidjs.com/solid-start/v2/reference/server/use-server) and in a [middleware](https://v1.solidjs.com/solid-start/v2/advanced/middleware). It works only on the server, so in a page it belongs into a function with `"use server"`.

The build for Node also runs on Bun and Deno. With Nitro's own builds for these two there is no request from Node, and the function throws.

A page that you [make while building](https://v1.solidjs.com/solid-start/v2/building-your-application/route-prerendering) is the same for everyone, and can't know a visitor. The same goes for one that Nitro [stores](https://nitro.build/docs/cache#using-route-rules).

## Let only some addresses in

`refuseStrangers` in the first example is [a list of addresses](../guides/allow-or-block-addresses.md). To close the whole app, ask it in a middleware:

```ts
// src/middleware/index.ts
import { createMiddleware } from "@solidjs/start/middleware";
import { refuseStrangers } from "../lib/visitor";

export default createMiddleware([(_event, next) => refuseStrangers() ?? next()]);
```

SolidStart runs that file only when `vite.config.ts` names it, as in `solidStart({ middleware: "./src/middleware/index.ts" })`. Without that, the list does nothing, and you get no error.

To close only a part, don't compare paths in the middleware. Each server function has an address of its own, `/_server`, so everyone could still call those of a protected page. Ask the list in the function that gives out the data:

```tsx
// src/routes/admin.tsx
import { createAsync, query } from "@solidjs/router";
import { HttpStatusCode } from "@solidjs/start";
import { ErrorBoundary } from "solid-js";
import { refuseStrangers } from "../lib/visitor";

const report = query(async () => {
  "use server";
  const refused = refuseStrangers();
  if (refused) throw refused;
  return "only for the office";
}, "report");

function Refused() {
  return (
    <>
      <HttpStatusCode code={403} />
      <p>Forbidden</p>
    </>
  );
}

export default function Admin() {
  const text = createAsync(() => report(), { deferStream: true });
  return (
    <ErrorBoundary fallback={<Refused />}>
      <p>{text()}</p>
    </ErrorBoundary>
  );
}
```

`ErrorBoundary` and `deferStream` give a stranger a page with a 403, where it would be a 500 without them. The page then shows every error of this function as a 403. In an API route it is one line, `const refused = refuseStrangers()`, and `return refused` when there is one.

What you write into a component is public, because it is in a JavaScript file that everyone can load. Only what your functions and API routes return stays behind the list.

Some things stay open in any case, because Nitro answers them before it asks your app:

- The files in `public/`, and every path that a [route rule](https://nitro.build/docs/routing#route-rules) with `proxy` passes on to another server. To close these, put the list into your load balancer.
- A page or a route that a rule with `cache` or `swr` stores. Everyone gets [the stored answer](../guides/allow-or-block-addresses.md#what-a-list-covers), so don't store what a list protects.
- [WebSockets](https://nitro.build/docs/websocket#upgrade), if you switched them on. Ask in the handler's `upgrade(request)`, with `hopwalk.resolve(nodeInput(request.runtime.node.req))`, and refuse a stranger with `throw new Response("Forbidden", { status: 403 })`.

## Where to go next

- [Limit requests](../guides/limit-requests.md) explains the key for a rate limit, here `resolveRequest().rateLimitKey()`.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
- [Call another service](../guides/call-another-service.md) passes the visitor's address on.
- [http or https](../guides/http-or-https.md) shows what your proxy has to send, so that `protocol` in the result is right.
