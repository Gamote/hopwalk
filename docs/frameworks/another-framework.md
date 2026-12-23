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
export const unreadable = () => hopwalk.resolve(unreadableInput());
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

`createAdapter` does what the Fastify and Express adapters do: it reads each request when it arrives and keeps one result for it. This one is for a framework whose middlewares get a context, with Node's request as `ctx.req`, and `next`. Another package reads Node's request:

```sh
pnpm add @hopwalk/adapter-node
```

```ts
import { createAdapter, Hopwalk } from "hopwalk";
import { type NodeRequestLike, nodeInput } from "@hopwalk/adapter-node";

interface Context {
  readonly req: NodeRequestLike;
}

const hopwalk = new Hopwalk();
const adapter = createAdapter(hopwalk, {
  name: "my-framework",
  input: (ctx: Context) => nodeInput(ctx.req),
});

// The first middleware of your app. Later, read adapter.resolve(ctx).visitor.
export async function hopwalkMiddleware(ctx: Context, next: () => Promise<void>) {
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

Many frameworks answer such an error with its `status`, 403. If yours doesn't, answer with the 403 yourself.

If your framework works out by itself whether the visitor used `http` or `https`, let it ask `adapter.resolve(ctx).protocol` first. Otherwise a secure cookie can fail [behind a proxy with the certificate](../guides/http-or-https.md).

If your framework has a proxy setting of its own, let hopwalk warn people about it. Two more functions of `createAdapter` answer how it is set: `trustsEveryProxy` returns `true` when the framework believes everyone, and `countsProxies` when it trusts a number of proxies without checking who connects. Both get the first request. If it can't tell, return `undefined`, and hopwalk asks again with the next one.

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

declare function sourceOf(socket: Socket): string | undefined; // the visitor's address

const hopwalk = new Hopwalk({
  proxies: [
    proxy({ name: "load-balancer", trust: ["10.10.0.0/20"], reads: { proxyProtocol: true } }),
  ],
  minimumAssurance: Assurance.WEAK,
});

export const hopwalkFastify = fastifyAdapter(hopwalk, {
  input: (req) => {
    const socket = req.socket as Socket;
    const source = sourceOf(socket);
    if (source === undefined) return nodeInput(req);
    return {
      ...nodeInput(req),
      connection: { kind: ConnectionKind.PROXY_PROTOCOL, address: socket.remoteAddress, source },
    };
  },
});
```

A load balancer can also connect without a visitor, for its own health check. There is no source then, and the example hands the request over as it is. It has no visitor, like [every health check](../guides/README.md#health-checks).

Your code should believe a PROXY header only on a connection from your load balancer, because anyone who reaches the port can send one. hopwalk checks that too, by comparing `socket.remoteAddress` with `trust`, so leave that address as it is. If your code puts the visitor's address there, hopwalk doesn't recognize the load balancer, and nobody has a visitor. With settings that list no proxy it is worse: the address is then `STRONG`, although nobody checked it.
