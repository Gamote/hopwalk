# Another framework

`resolve` needs to know how the request arrived, and its headers. You can write both yourself:

```ts
import { ConnectionKind, Hopwalk, unreadableInput } from "hopwalk";

const hopwalk = new Hopwalk();

export function resolveRequest(request: Request, remoteAddress: string | undefined) {
  return hopwalk.resolve({
    connection: { kind: ConnectionKind.TCP, address: remoteAddress },
    headers: request.headers,
  });
}

// When your own code can't read the request, this still gives you a result, without an address:
export const unreadable = hopwalk.resolve(unreadableInput());
```

`address` is the address of the network connection, as your server gives it to you, and never one from a header. `headers` can be a Web `Headers`, or any object with a `get` that returns `null` for a missing header and joins repeated ones with `", "`. Express's request has a `get` too, but it drops some repeated headers, so don't pass that.

`connection` depends on how the request arrived:

| How the request arrived     | `connection`                                               |
| --------------------------- | ---------------------------------------------------------- |
| over the network            | `{ kind: ConnectionKind.TCP, address }`                    |
| through a Unix socket       | `{ kind: ConnectionKind.UNIX_SOCKET }`                     |
| with the PROXY protocol     | `{ kind: ConnectionKind.PROXY_PROTOCOL, address, source }` |
| a platform called your code | `{ kind: ConnectionKind.PLATFORM, name }`                  |

An address that arrives through a platform is `WEAK`, unless you add `treatAsStrong` with your reason to this last one.

If your server has the certificate itself, add `protocol: "https"` beside `connection` and `headers`, so that [`protocol`](../reference/result.md#protocol) is right for visitors who come without a proxy. Take it from the connection and never from a header.

## Write an adapter

`createAdapter` does what the Fastify and Express adapters do: it reads each request when it arrives and keeps one result for it. This one is for Koa, and reads Node's request with another package:

```sh
pnpm add @hopwalk/adapter-node
```

```ts
import { createAdapter, Hopwalk } from "hopwalk";
import { type NodeRequestLike, nodeInput } from "@hopwalk/adapter-node";

interface KoaContext {
  readonly req: NodeRequestLike;
}

const hopwalk = new Hopwalk();
const adapter = createAdapter(hopwalk, {
  name: "koa",
  input: (ctx: KoaContext) => nodeInput(ctx.req),
});

// The first middleware of your app. Later, read adapter.resolve(ctx).visitor.
export async function hopwalkKoa(ctx: KoaContext, next: () => Promise<void>) {
  adapter.capture(ctx);
  await next();
}
```

`adapter.allowOnly(list)` and `adapter.allowAllExcept(list)` give you a function for [a list of addresses](../guides/allow-or-block-addresses.md#let-only-some-addresses-in). It takes the request, and returns the error that a refused one ends with:

```ts
import type { AccessRefusedError } from "hopwalk";

type Refuse<Context> = (ctx: Context) => AccessRefusedError | undefined;

// A middleware for one list, as in listed(adapter.allowOnly(["198.51.100.0/24"])).
export function listed<Context>(refuse: Refuse<Context>) {
  return async (ctx: Context, next: () => Promise<void>) => {
    const error = refuse(ctx);
    if (error !== undefined) throw error;
    await next();
  };
}
```

Koa answers such an error by its `statusCode`, 403. If your framework doesn't do that, answer with the 403 yourself.

If your framework has a proxy setting of its own, let hopwalk warn people about it. Two more functions of `createAdapter` answer how it is set: `trustsEveryProxy` returns `true` when the framework believes everyone, and `countsProxies` when it trusts a number of proxies without checking who connects. Both get the first request.

## Pass on a PROXY protocol address

If your code reads the PROXY protocol, hand the visitor's address to the adapter with `input`. Here `sourceOf` stands for your own code, and `nodeInput` comes from another package:

```sh
pnpm add @hopwalk/adapter-node
```

```ts
import type { Socket } from "node:net";
import { Assurance, ConnectionKind, Hopwalk, proxy } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import { nodeInput } from "@hopwalk/adapter-node";

declare function sourceOf(socket: unknown): string;

const hopwalk = new Hopwalk({
  proxies: [
    proxy({ name: "load-balancer", trust: ["10.10.0.0/20"], reads: { proxyProtocol: true } }),
  ],
  minimumAssurance: Assurance.WEAK,
});

export const hopwalkFastify = fastifyAdapter(hopwalk, {
  input: (req) => ({
    ...nodeInput(req),
    connection: {
      kind: ConnectionKind.PROXY_PROTOCOL,
      address: (req.socket as Socket).remoteAddress,
      source: sourceOf(req.socket),
    },
  }),
});
```

## Pass hopwalk to a function

If one file holds your settings and another creates the app, let the function take a `Hopwalk` with any list of proxies. A test can then pass different settings:

```ts
import Fastify from "fastify";
import type { AnyProxy, Hopwalk } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

export async function createApp<Proxies extends readonly AnyProxy[]>(hopwalk: Hopwalk<Proxies>) {
  const hopwalkFastify = fastifyAdapter(hopwalk);
  const app = Fastify();
  await app.register(hopwalkFastify);
  app.get("/", (request) => {
    const { visitor } = hopwalkFastify.resolve(request);
    return { ip: visitor?.ip ?? "unknown" };
  });
  return app;
}
```

Plain `Hopwalk` as the type would accept only settings without any proxies.
