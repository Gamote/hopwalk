# Hono

```sh
pnpm add hopwalk @hopwalk/adapter-hono
```

The adapter is a middleware, and it is the same on Node, Bun and Deno. This app runs on Node, with [`@hono/node-server`](https://hono.dev/docs/getting-started/nodejs):

```ts
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { honoAdapter } from "@hopwalk/adapter-hono";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});
const hopwalkHono = honoAdapter(hopwalk);

const app = new Hono();
app.use(hopwalkHono); // before everything else

app.get("/", (c) => {
  const { visitor } = hopwalkHono.resolve(c);
  return c.json({ ip: visitor?.ip ?? "unknown" });
});

serve(app);
```

On Bun, write `export default app` in place of the last line, and on Deno `Deno.serve(app.fetch)`. Neither needs `@hono/node-server`.

`visitor` is `undefined` when a check failed, or when hopwalk isn't as sure of the address as [`minimumAssurance`](../reference/settings.md#minimumassurance) asks for. So decide what your route does without an address.

## Register it first

Hono runs middlewares [in the order in which you register them](https://hono.dev/docs/guides/middleware#execution-order), and hopwalk belongs before all others. Node and Bun forget a visitor's address once they disconnect, so the adapter saves it as soon as the request arrives. Behind a slow middleware it may already be gone.

On Bun there is one more reason. Bun knows the address only for the original request, and `bodyLimit` hands on a copy when a body comes without a `Content-Length`. `methodOverride` and `mount` even start over with a copy, so on Bun nobody has an address behind these two, wherever the adapter stands. A list then refuses everybody.

A route that comes before the adapter still gets the visitor, unless they left early, and hopwalk logs the warning `ADAPTER_REGISTERED_LATE` once.

## Let only some addresses in

`allowOnly` gives you a middleware for [a list of addresses](../guides/allow-or-block-addresses.md), and so does `allowAllExcept`. Put it in the route that it protects, or before your routes with `app.use`, but never after them. A path in `app.use` stands only for itself: `app.use("/admin", ...)` leaves `/admin/users` open, and `app.use("/admin/*", ...)` covers both.

```ts
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { AccessRefusedError, Hopwalk, ipRanges, proxy } from "hopwalk";
import { honoAdapter } from "@hopwalk/adapter-hono";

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
const hopwalkHono = honoAdapter(hopwalk);

const app = new Hono();
app.use(hopwalkHono);
app.use(async (c, next) => {
  await next();
  const cause = c.error?.cause;
  if (cause instanceof AccessRefusedError)
    console.warn(cause.message, cause.reason, cause.clientIp);
});

app.get("/admin", hopwalkHono.allowOnly(["198.51.100.0/24"]), (c) => c.text("only for the office"));

serve(app);
```

Everybody else gets the status 403 and the word "Forbidden". The adapter throws Hono's own [`HTTPException`](https://hono.dev/docs/api/exception) for that, so an `onError` that you copied from Hono's documentation answers correctly. On Deno, take Hono from npm for that, as in `npm:hono`. Hono from JSR doesn't know the exception as its own, and the same `onError` then answers with a 500. Hono doesn't log such an exception. That is what the second middleware is for: it writes down [the reason](../reference/codes.md#refused-requests) and the address.

## http or https

Behind a proxy with the certificate, `c.req.url` starts with `http`, and Hono has no setting for that. Ask `hopwalkHono.resolve(c).protocol` instead, and name the header in your settings, as [http or https](../guides/http-or-https.md) shows.

On Deno, `protocol` stays `undefined` for someone who comes without a proxy. Deno tells it only as a part of the request's URL, and a visitor can write that part.

## When your code calls `app.fetch`

Hono learns who connected from the second argument of `fetch`. If your own code calls it, as in some examples for a reverse proxy, pass both on: `app.fetch(request, env)`. Otherwise nobody has an address, and hopwalk warns once that the input function of the hono adapter failed.

On other platforms, tell the adapter how to read the request. On AWS Lambda, [`handle`](https://hono.dev/docs/getting-started/aws-lambda) puts the event into `c.env`:

```sh
pnpm add @hono/aws-lambda @hopwalk/adapter-aws-lambda
```

```ts
import { handle } from "@hono/aws-lambda";
import { Hono } from "hono";
import { Assurance, Hopwalk } from "hopwalk";
import { type AwsLambdaEventLike, awsLambdaInput } from "@hopwalk/adapter-aws-lambda";
import { honoAdapter } from "@hopwalk/adapter-hono";

const hopwalk = new Hopwalk({ minimumAssurance: Assurance.WEAK });
const hopwalkHono = honoAdapter(hopwalk, {
  input: (c) => awsLambdaInput((c.env as { event: AwsLambdaEventLike }).event),
});

const app = new Hono();
app.use(hopwalkHono);
app.get("/", (c) => c.text(hopwalkHono.resolve(c).visitor?.ip ?? "unknown"));

export const handler = handle(app);
```

## Where to go next

- [Choose your setup](../setups/README.md) has the settings for what stands in front of your app.
- [Limit requests](../guides/limit-requests.md) explains the key for a rate limit. In [`hono-rate-limiter`](https://github.com/rhinobase/hono-rate-limiter) it is `keyGenerator: (c) => hopwalkHono.resolve(c).rateLimitKey()`.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
- [Testing](../guides/testing.md) shows how to send your app requests like the ones from your proxy.
