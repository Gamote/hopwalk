# Nuxt

This page is for Nuxt on your own server, on Node, Bun or Deno. If a platform such as Vercel runs your app, start with [its page](../setups/README.md) instead.

```sh
pnpm add hopwalk
```

When the server renders a page that calls your API with [`useFetch`](https://nuxt.com/docs/4.x/api/composables/use-fetch), nobody connects: Nuxt calls the route inside the app, with the headers of the visitor. So hopwalk can't check your proxy by its address, and the proxy has to prove itself in another way. In this example nginx sends [a secret](../setups/nginx.md#send-a-secret) that only nginx and your app know:

```ts
// server/utils/visitor.ts
import { ConnectionKind, Hopwalk, proxy, secretHeader } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "nginx",
      trust: secretHeader("x-nginx-secret", process.env.NGINX_SECRET),
      reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
      edge: true,
    }),
  ],
});

/** The result for the request with these headers. */
export function resolveRequest({ headers }: { headers: Headers }) {
  return hopwalk.resolve({
    connection: {
      kind: ConnectionKind.PLATFORM,
      name: "nuxt",
      treatAsStrong: "nginx proves itself with a secret",
    },
    headers,
  });
}
```

A server route asks it like this:

```ts
// server/api/ip.get.ts
import { defineEventHandler } from "h3";
import { resolveRequest } from "../utils/visitor";

export default defineEventHandler((event) => {
  const { visitor } = resolveRequest(event);
  return { ip: visitor?.ip ?? "unknown" };
});
```

`visitor` is `undefined` for everyone who comes around nginx, also on your own computer, so decide what your route does without an address. It is `undefined` for all requests when `NGINX_SECRET` is missing where the app runs, and hopwalk then warns with [`SECRET_MISSING`](../reference/codes.md#warnings).

The address is `STRONG`, thanks to the secret. `treatAsStrong` says so, because hopwalk can't see the connection. [`edge: true`](../how-it-works.md#a-proxy-missing-from-your-settings) refuses private addresses, which would come from a proxy that you forgot. Leave it out only if your visitors have private addresses themselves, as in an office network.

## Two ways to lose the visitor

- `$fetch("/api/ip")` in a page passes no headers on while the server renders it. Use `useFetch`, or [`useRequestFetch`](https://nuxt.com/docs/4.x/api/composables/use-request-fetch) if you need a function.
- A page or a route that Nuxt [stores](https://nuxt.com/docs/4.x/guide/concepts/rendering#route-rules), with `swr` or `isr`, runs [without the visitor's headers](https://nitro.build/docs/cache). It is the same for everyone, so ask for the visitor somewhere else.

## Let only some addresses in

[A list of addresses](../guides/allow-or-block-addresses.md) belongs in front of the data, which is your API. The code of a page is in the files that every browser gets.

```ts
// server/utils/office.ts
import { createError, type H3Event } from "h3";
import { Assurance, ipRanges } from "hopwalk";
import { resolveRequest } from "./visitor";

const office = ipRanges(["198.51.100.0/24"]);

export function officeOnly(event: H3Event) {
  const result = resolveRequest(event);
  const visitor = result.clientWith({ minimumAssurance: Assurance.STRONG });
  if (visitor === undefined || !office.has(visitor.ip)) {
    console.warn(result.logFields());
    throw createError({ status: 403, statusText: "Forbidden" });
  }
}
```

```ts
// server/api/admin.get.ts
import { defineEventHandler } from "h3";
import { officeOnly } from "../utils/office";

export default defineEventHandler({
  onRequest: officeOnly,
  handler: () => "only for the office",
});
```

To protect the whole app, call it in a [server middleware](https://nuxt.com/docs/4.x/directory-structure/server). `import.meta.prerender` is true while Nuxt makes pages for the build, when nobody visits:

```ts
// server/middleware/office.ts
import { defineEventHandler } from "h3";
import { officeOnly } from "../utils/office";

export default defineEventHandler((event) => {
  if (!import.meta.prerender) officeOnly(event);
});
```

Three things stay open even then, because Nuxt answers them before it asks a middleware: pages made while building, the files in `public/`, and every path that [a route rule](https://nuxt.com/docs/4.x/guide/concepts/rendering#route-rules) with `proxy` passes on to another server. To close them too, put the list into nginx.

[WebSockets](https://v2.nitro.build/guide/websocket) stay open as well, if you switched them on. Ask in the handler's `upgrade(request)`, where `resolveRequest(request)` works too, and refuse a stranger with `throw new Response("Forbidden", { status: 403 })`.

## Limit requests with nuxt-security

```sh
pnpm add nuxt-security
```

[nuxt-security](https://nuxt-security.vercel.app/middleware/rate-limiter) limits how many requests one address can send. By itself it takes the first address in `X-Forwarded-For`, so a visitor who makes up a new one for each request never reaches the limit. Write the key that hopwalk counts by into a header of your own:

```ts
// server/plugins/client-address.ts
import { resolveRequest } from "../utils/visitor";

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("request", (event) => {
    event.node.req.headers["x-client-address"] = resolveRequest(event).rateLimitKey();
  });
});
```

Then name this header in `nuxt.config.ts`:

```ts
export default defineNuxtConfig({
  modules: ["nuxt-security"],
  security: { rateLimiter: { ipHeader: "x-client-address" } },
});
```

A visitor can send this header too, but the plugin writes over it. [Limit requests](../guides/limit-requests.md) explains the key, which is there for every request. Requests that didn't come through nginx all share one. So do the calls that your app makes with `$fetch` while the server renders a page, because they don't carry the visitor's headers. With many visitors, such a call soon gets a 429 for everybody. Use `useFetch` there, as described [above](#two-ways-to-lose-the-visitor).

## Keep the secret in your app

The secret arrives with the other headers, and Nuxt can pass all of them on to another server. Whoever runs that server could then make up addresses in your app.

`useRequestFetch` sends them [to every address that you give it](https://nuxt.com/docs/4.x/api/composables/use-request-fetch), and so does `event.$fetch` in a server route. Use these two only for paths of your own app, such as `/api/ip`, and `$fetch` for everything else.

A route rule with `proxy` sends them too. Empty the header in the rule:

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  routeRules: {
    "/partner/**": {
      proxy: { to: "https://partner.example/**", headers: { "x-nginx-secret": "" } },
    },
  },
});
```

If your own code calls another service, send it [`headersForNextService()`](../guides/call-another-service.md) without an argument. That gives it the address and the protocol.

## Where to go next

- [Limit requests](../guides/limit-requests.md) explains the key for a rate limit, `resolveRequest(event).rateLimitKey()`.
- [http or https](../guides/http-or-https.md) shows what nginx has to send, so that `protocol` in the result is right.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
- [Choose your setup](../setups/README.md) has the settings for what else stands in front of your app, such as a CDN.
