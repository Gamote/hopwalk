# tRPC

[tRPC](https://trpc.io) calls your function `createContext` for each request, and hands what it returns to your procedures. Ask hopwalk in that function. This example is for tRPC's own server on Node, and [other servers](#other-servers) differ in one line.

```sh
pnpm add hopwalk @hopwalk/adapter-node
```

```ts
import { nodeInput } from "@hopwalk/adapter-node";
import { initTRPC } from "@trpc/server";
import { type CreateHTTPContextOptions, createHTTPServer } from "@trpc/server/adapters/standalone";
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

function createContext({ req }: CreateHTTPContextOptions) {
  return { result: hopwalk.resolve(nodeInput(req)) };
}

const t = initTRPC.context<typeof createContext>().create();
const router = t.router({
  ip: t.procedure.query(({ ctx }) => ctx.result.visitor?.ip ?? "unknown"),
});

createHTTPServer({ router, createContext }).listen(3000);
```

`visitor` is `undefined` when a check failed, or when hopwalk isn't as sure of the address as [`minimumAssurance`](../reference/settings.md#minimumassurance) asks for. If `createContext` waits for something else, such as a session, ask hopwalk first. Once a visitor has left, Node forgets the address.

## Other servers

| tRPC on                                                                       | What `createContext` does with its `{ req }`                                            |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [Express](express.md)                                                         | `{ result: hopwalkExpress.resolve(req) }`                                               |
| [Fastify](fastify.md)                                                         | `{ result: hopwalkFastify.resolve(req) }`                                               |
| a [WebSocket](https://trpc.io/docs/server/websockets), with `applyWSSHandler` | `{ result: hopwalk.resolve(nodeInput(req)) }`                                           |
| [Next.js](nextjs.md), or another framework with the fetch adapter             | `{ result: await resolveRequest() }`, with the function from the page on that framework |

In Express and Fastify, register the adapter before tRPC.

If you switch on `useWSS` in Fastify, `createContext` gets Node's own request for a WebSocket, although its type says otherwise. Then write `"raw" in req ? hopwalkFastify.resolve(req) : hopwalk.resolve(nodeInput(req))`.

## Let only some addresses in

For all of tRPC, put [a list](../guides/allow-or-block-addresses.md) in front of it, as in `app.use("/trpc", hopwalkExpress.allowOnly([...]), createExpressMiddleware({ router, createContext }))`. Calls over a WebSocket don't pass it in Express, so ask [where the connection opens](../guides/allow-or-block-addresses.md#what-a-list-covers) as well.

A single procedure needs its list inside tRPC. Its path is no place for one, because tRPC answers [several procedures in one request](https://trpc.io/docs/client/links/httpBatchLink), and `/trpc/ip,report` doesn't begin with `/trpc/report`. A [middleware](https://trpc.io/docs/server/middlewares) sees each call:

```ts
import { initTRPC, TRPCError } from "@trpc/server";
import { Assurance, type ClientAddress, ipRanges } from "hopwalk";

const office = ipRanges(["198.51.100.0/24"]);

const t = initTRPC.context<{ result: ClientAddress }>().create();

const officeProcedure = t.procedure.use(({ ctx, next }) => {
  const visitor = ctx.result.clientWith({ minimumAssurance: Assurance.STRONG });
  if (visitor === undefined || !office.has(visitor.ip)) throw new TRPCError({ code: "FORBIDDEN" });
  return next();
});

export const router = t.router({
  report: officeProcedure.query(() => "only for the office"),
});
```

The list needs a `STRONG` address, so your settings have to say [why nobody else reaches the app](../reference/settings.md#what-trust-takes). Until then it refuses everybody.

## Limit requests

A limit in front of tRPC counts a request with ten calls once. So count in a middleware as well when each call matters, as with a login. This one uses [`rate-limiter-flexible`](https://github.com/animir/node-rate-limiter-flexible):

```sh
pnpm add rate-limiter-flexible
```

```ts
import { initTRPC, TRPCError } from "@trpc/server";
import type { ClientAddress } from "hopwalk";
import { RateLimiterMemory } from "rate-limiter-flexible";

const tries = new RateLimiterMemory({ points: 5, duration: 60 });

const t = initTRPC.context<{ result: ClientAddress }>().create();

const limitedProcedure = t.procedure.use(async ({ ctx, next }) => {
  await tries.consume(ctx.result.rateLimitKey()).catch(() => {
    throw new TRPCError({ code: "TOO_MANY_REQUESTS" });
  });
  return next();
});

export const router = t.router({
  login: limitedProcedure
    .input((value) => String(value))
    .mutation(({ input }) => input === process.env.PASSWORD),
});
```

## Where to go next

- [Choose your setup](../setups/README.md) has the settings for what stands in front of your app.
- [Limit requests](../guides/limit-requests.md) says who gets which key.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
