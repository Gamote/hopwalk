# GraphQL

A GraphQL server calls a function of yours for each request, and hands what it returns, the context, to your resolvers. Ask hopwalk in that function. This example is for [Apollo Server](https://www.apollographql.com/docs/apollo-server/data/context) on its own, and [other servers](#other-servers) differ in one line.

```sh
pnpm add hopwalk @hopwalk/adapter-node
```

```ts
import { ApolloServer } from "@apollo/server";
import { startStandaloneServer } from "@apollo/server/standalone";
import { nodeInput } from "@hopwalk/adapter-node";
import { Assurance, type ClientAddress, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

interface Context {
  readonly result: ClientAddress;
}

const server = new ApolloServer<Context>({
  typeDefs: "type Query { ip: String! }",
  resolvers: {
    Query: {
      ip: (_parent: unknown, _args: unknown, { result }: Context) =>
        result.visitor?.ip ?? "unknown",
    },
  },
});

await startStandaloneServer(server, {
  listen: { port: 3000 },
  context: async ({ req }) => ({ result: hopwalk.resolve(nodeInput(req)) }),
});
```

`visitor` is `undefined` when a check failed, or when hopwalk isn't as sure of the address as [`minimumAssurance`](../reference/settings.md#minimumassurance) asks for. If your function waits for something else, such as a session, ask hopwalk first. Once a visitor has left, Node forgets the address.

## Other servers

Inside Express or Fastify, register [the adapter](README.md) before your GraphQL server, and ask it in the function for the context:

| Server                                                                                                         | The function for the context                                             |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Apollo Server on Express                                                                                       | `async ({ req }) => ({ result: hopwalkExpress.resolve(req) })`           |
| Apollo Server on Fastify                                                                                       | `async (request) => ({ result: hopwalkFastify.resolve(request) })`       |
| [Mercurius](https://mercurius.dev/)                                                                            | `(request) => ({ result: hopwalkFastify.resolve(request) })`             |
| [GraphQL Yoga](https://the-guild.dev/graphql/yoga-server/docs/features/context) on Node                        | `({ req }) => ({ result: hopwalk.resolve(nodeInput(req)) })`             |
| [`graphql-ws`](https://the-guild.dev/graphql/ws/guides/recipes) on [`ws`](ws.md), for queries over a WebSocket | `({ extra }) => ({ result: hopwalk.resolve(nodeInput(extra.request)) })` |

In Fastify, `graphql-ws` has the request of Fastify, so there it is `hopwalkFastify.resolve(extra.request)`. For queries over a WebSocket, Mercurius asks [a second function](https://github.com/mercurius-js/mercurius/blob/master/docs/api/options.md#plugin-options), `subscription.context`. It gets the request as its second argument: `(_socket, request) => ({ result: hopwalkFastify.resolve(request) })`.

## Limit requests

A limit in front of your GraphQL server counts requests, and one request can hold many operations. Someone who asks for the same field under ten names gets ten tries at a password and is counted once. So a field like that needs [a limit](../guides/limit-requests.md) in its resolver, for example with [`rate-limiter-flexible`](https://github.com/animir/node-rate-limiter-flexible):

```sh
pnpm add rate-limiter-flexible
```

```ts
import { GraphQLError } from "graphql";
import type { ClientAddress } from "hopwalk";
import { RateLimiterMemory } from "rate-limiter-flexible";

const tries = new RateLimiterMemory({ points: 5, duration: 60 });

export const resolvers = {
  Mutation: {
    async login(
      _parent: unknown,
      { password }: { password: string },
      { result }: { result: ClientAddress },
    ) {
      await tries.consume(result.rateLimitKey()).catch(() => {
        throw new GraphQLError("Too many tries", { extensions: { code: "TOO_MANY_REQUESTS" } });
      });
      return password === process.env.PASSWORD;
    },
  },
};
```

If you take another limiter, try it with ten requests at the same time. One that reads its counter, waits and only then writes it lets all ten through.

## Let only some addresses in

For all of GraphQL, put [a list](../guides/allow-or-block-addresses.md) in front of the server, as in `app.use("/graphql", hopwalkExpress.allowOnly([...]), express.json(), expressMiddleware(server, { context }))`. Queries over a WebSocket don't pass it in Express, so ask [where the connection opens](../guides/allow-or-block-addresses.md#what-a-list-covers) as well.

For a single field, ask in its resolver:

```ts
import { GraphQLError } from "graphql";
import { Assurance, type ClientAddress, ipRanges } from "hopwalk";

const office = ipRanges(["198.51.100.0/24"]);

export const resolvers = {
  Query: {
    report(_parent: unknown, _args: unknown, { result }: { result: ClientAddress }) {
      const visitor = result.clientWith({ minimumAssurance: Assurance.STRONG });
      if (visitor === undefined || !office.has(visitor.ip))
        throw new GraphQLError("Forbidden", { extensions: { code: "FORBIDDEN" } });
      return "only for the office";
    },
  },
};
```

The list needs a `STRONG` address, so your settings have to say [why nobody else reaches the app](../reference/settings.md#what-trust-takes). Until then it refuses everybody.

If your server stores answers, as with [Apollo's cache](https://www.apollographql.com/docs/apollo-server/performance/caching), leave such a field out of it. Otherwise everyone gets [the stored answer](../guides/allow-or-block-addresses.md#what-a-list-covers).

## In NestJS

The decorator from [the page on NestJS](nestjs.md) finds no request in a resolver. Export `hopwalk` from `hopwalk.ts` as well, and write one that knows [where GraphQL keeps it](https://docs.nestjs.com/graphql/other-features):

```ts
// graphql-visitor.ts
import { nodeInput } from "@hopwalk/adapter-node";
import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import { GqlExecutionContext } from "@nestjs/graphql";
import { hopwalk, hopwalkFastify } from "./hopwalk.js";

/** Gives a resolver the visitor, as in `ip(@GraphqlVisitor() visitor: ClientAddress["visitor"])`. */
export const GraphqlVisitor = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const { req } = GqlExecutionContext.create(context).getContext();
  // Over a WebSocket, Apollo has Node's own request, in `extra`.
  const result = req.extra
    ? hopwalk.resolve(nodeInput(req.extra.request))
    : hopwalkFastify.resolve(req);
  return result.visitor;
});
```

With Mercurius, subscriptions and everything else over a WebSocket have a context of their own, without a request. Give it one in the settings of the driver, with `subscription: { context: (_socket, request) => ({ req: request }) }`.

The guard from the page on NestJS finds no request in a resolver either, and refuses everybody. Ask the list in the resolver itself, [as above](#let-only-some-addresses-in).

## Where to go next

- [Choose your setup](../setups/README.md) has the settings for what stands in front of your app.
- [Limit requests](../guides/limit-requests.md) says who gets which key.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
