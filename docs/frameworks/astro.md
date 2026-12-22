# Astro

This page is for Astro on your own server, with [`@astrojs/node`](https://docs.astro.build/en/guides/integrations-guide/node/). If a platform such as Vercel runs your app, start with [its page](../setups/README.md) instead.

```sh
pnpm add hopwalk
```

Don't give Astro's `clientAddress` to hopwalk as the connection. With [`allowedDomains`](https://docs.astro.build/en/reference/configuration-reference/#securityalloweddomains) set, it is the first address in `X-Forwarded-For`. A visitor can write that one, unless your proxy replaces the header. Let your proxy prove itself with a secret instead. In this example nginx sends [one](../setups/nginx.md#send-a-secret) that only nginx and your app know, together with the two headers that hopwalk reads:

```ts
// src/lib/visitor.ts
import { timingSafeEqual } from "node:crypto";
import { ConnectionKind, credential, Hopwalk, proxy } from "hopwalk";

const secret = Buffer.from(process.env.NGINX_SECRET ?? "");

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "nginx",
      trust: credential("nginx-secret", (input) => {
        const sent = Buffer.from(input.headers.get("x-nginx-secret") ?? "");
        return secret.length > 0 && sent.length === secret.length && timingSafeEqual(sent, secret);
      }),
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
      name: "astro",
      treatAsStrong: "nginx proves itself with a secret",
    },
    headers,
  });
}
```

An endpoint asks it like this:

```ts
// src/pages/ip.ts
import type { APIRoute } from "astro";
import { resolveRequest } from "../lib/visitor";

export const prerender = false;

export const GET: APIRoute = ({ request }) => {
  const { visitor } = resolveRequest(request);
  return Response.json({ ip: visitor?.ip ?? "unknown" });
};
```

In a page it is `resolveRequest(Astro.request).visitor`, and in an action `resolveRequest(context.request).visitor`. Each needs `export const prerender = false`, or [`output: "server"`](https://docs.astro.build/en/reference/configuration-reference/#output) in your configuration. A page that Astro makes while building is the same for everyone, and can't know a visitor. The same goes for one that Astro [stores](https://docs.astro.build/en/guides/caching/).

`visitor` is `undefined` for everyone who comes around nginx, also on your own computer, so decide what your route does without an address. It is `undefined` for all requests when `NGINX_SECRET` is missing where the app runs.

The address is `STRONG`, thanks to the secret. `treatAsStrong` says so, because hopwalk can't see the connection. [`edge: true`](../how-it-works.md#a-proxy-missing-from-your-settings) refuses private addresses, which would come from a proxy that you forgot. Leave it out only if your visitors have private addresses themselves, as in an office network.

## Let only some addresses in

[A list of addresses](../guides/allow-or-block-addresses.md) belongs into Astro's [middleware](https://docs.astro.build/en/guides/middleware/). A path can be written in several ways, so don't compare it. Ask which file Astro found for it. `routePattern` starts with `/admin` for everything in `src/pages/admin/`:

```ts
// src/middleware.ts
import type { MiddlewareHandler } from "astro";
import { Assurance, ipRanges } from "hopwalk";
import { resolveRequest } from "./lib/visitor";

const office = ipRanges(["198.51.100.0/24"]);

export const onRequest: MiddlewareHandler = (context, next) => {
  if (context.isPrerendered || !context.routePattern.startsWith("/admin")) return next();
  const result = resolveRequest(context.request);
  const visitor = result.clientWith({ minimumAssurance: Assurance.STRONG });
  if (visitor === undefined || !office.has(visitor.ip)) {
    console.warn(result.logFields());
    return new Response("Forbidden", { status: 403 });
  }
  return next();
};
```

Some things stay open:

- Files outside that folder that answer under `/admin` as well, such as `src/pages/[...slug].astro` or `src/pages/[section]/things.astro`.
- [Actions](https://docs.astro.build/en/guides/actions/) and [server islands](https://docs.astro.build/en/guides/server-islands/), also those of a page under `/admin`. Each has an address of its own, `/_actions/...` and `/_server-islands/...`. Ask for the visitor inside.
- Pages that Astro makes while building, and the files in `public/`. Astro sends them without asking the middleware. To close them too, put the list into nginx.
- Answers that Astro stores, with `routeRules` or `Astro.cache.set()`. It sends them without asking the middleware, so everyone gets what the first allowed visitor got. Don't store what a list protects.

To close the first two, leave `routePattern` out of the condition, so that the list covers the whole app.

## Keep the secret in your app

The secret arrives with the other headers. When your code calls another service, don't pass the headers of the request on as they are, because whoever knows the secret can make up addresses in your app. Send [`headersForNextService()`](../guides/call-another-service.md) without an argument instead. That gives the service the address and the protocol.

## Where to go next

- [Limit requests](../guides/limit-requests.md) explains the key for a rate limit, `resolveRequest(Astro.request).rateLimitKey()`.
- [http or https](../guides/http-or-https.md) shows what nginx has to send, so that `protocol` in the result is right.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
- [Choose your setup](../setups/README.md) has the settings for what else stands in front of your app, such as a CDN.
