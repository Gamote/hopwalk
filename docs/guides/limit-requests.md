# Limit requests

```sh
pnpm add @fastify/rate-limit
```

[`@fastify/rate-limit`](https://github.com/fastify/fastify-rate-limit) counts requests by a key, and `rateLimitKey()` gives it the right one:

```ts
import rateLimit from "@fastify/rate-limit";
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
await app.register(rateLimit, {
  max: 100,
  timeWindow: "1 minute",
  keyGenerator: (request) => hopwalkFastify.resolve(request).rateLimitKey(),
});

app.get("/", (request) => {
  const { visitor } = hopwalkFastify.resolve(request);
  return `hello ${visitor?.ip ?? "stranger"}`;
});
app.get("/health", { config: { rateLimit: false } }, () => "ok");
```

[`express-rate-limit`](https://github.com/express-rate-limit/express-rate-limit) takes the same line, `keyGenerator: (req) => hopwalkExpress.resolve(req).rateLimitKey()`, and so does [`hono-rate-limiter`](https://github.com/rhinobase/hono-rate-limiter) with `hopwalkHono.resolve(c)`. In [`koa-ratelimit`](https://github.com/koajs/ratelimit) the option is called `id`.

A limit counts only the requests that pass it. In Express and Koa that leaves out WebSockets, and a limit on one path leaves out whatever else gives out the same thing, as with [a list of addresses](allow-or-block-addresses.md#what-a-list-covers). In GraphQL and tRPC, one request can hold many operations. The pages on [GraphQL](../frameworks/graphql.md#limit-requests) and [tRPC](../frameworks/trpc.md#limit-requests) show how to count each of them.

A request always gets a key, also when it has no visitor:

| Who sends the request                       | The key                                 |
| ------------------------------------------- | --------------------------------------- |
| a visitor                                   | their address                           |
| someone who went around one of your proxies | the address that connected in its place |
| someone whose address hopwalk can't tell    | the address that connected to your app  |

So whoever goes around a proxy never uses up a visitor's limit. In the last row nobody can choose their key either, but they all share one. Health checks belong there too, which is why the health route has no limit. The same happens to every visitor of a proxy whose address isn't in `trust` yet, until you add it.

A home has at least a whole `/64` network of IPv6 addresses, so one visitor could use a new address for every request. That is why the key of an IPv6 address is its network, such as `2001:db8:1:2::/64`. Many homes [have a `/56`](https://www.ripe.net/publications/docs/ripe-690/), which is 256 of these networks. If someone uses that against you, write `rateLimitKey({ ipv6: 56 })`. Phones often have a single `/64` each, so up to 256 of them would then share a limit. A [wrong size](../reference/result.md#ratelimitkey) never stops a request.

Your limiter may have a list of its own for addresses without a limit, such as `allowList` in `@fastify/rate-limit`. It compares them with the key, so write an IPv6 network there in the form above.

A login package can have a limit of its own that doesn't ask hopwalk. [Give other tools the address](give-other-tools-the-address.md#better-auth) shows what to do for better-auth.

Behind a CDN, someone with an account there may get around a limit on a `WEAK` address. If that matters to you, [make the address `STRONG`](../setups/cloudflare.md#make-cloudflares-address-strong) first.
