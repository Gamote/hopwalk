# Frameworks

This page shows how to get the visitor's address in your framework. The examples use the settings for one load balancer, so replace them with [your own](choose-your-setup.md).

## Fastify

```sh
pnpm add hopwalk @hopwalk/adapter-fastify
```

Register the adapter on the root instance, before your own hooks and routes. Then call its `resolve` with the request, in a route or in a hook:

```ts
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

app.get("/", (request) => {
  const { visitor } = hopwalkFastify.resolve(request);
  return { ip: visitor?.ip ?? "unknown" };
});

await app.listen({ port: 3000 });
```

`visitor` is `undefined` when a check failed, or when hopwalk isn't as sure of the address as [`minimumAssurance`](../reference/settings.md#minimumassurance) asks for. So decide what your route does without an address.

Registering and resolving are separate steps, because they happen at different moments. The adapter saves how each request arrived as soon as it arrives, since Node forgets a visitor's address once they disconnect. `resolve` works out the address of one request from what was saved. A route that never asks costs almost nothing, and one that asks twice gets the same result without doing the work again.

One registration covers the routes of every plugin.

A result holds [more than the visitor](../reference/result.md), such as the fields for a log:

```ts
import Fastify from "fastify";
import { Hopwalk } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

const hopwalk = new Hopwalk(); // with your own settings
const hopwalkFastify = fastifyAdapter(hopwalk);

const app = Fastify({ logger: true });
await app.register(hopwalkFastify);

app.addHook("onRequest", async (request) => {
  if (request.routeOptions.url === "/health") return; // a health check has no visitor
  request.log.info(hopwalkFastify.resolve(request).logFields());
});
```

Fastify calls a log serializer, and a [`frameworkErrors`](https://fastify.dev/docs/latest/Reference/Server/#frameworkerrors) handler for a URL it can't read, before any hook runs. `resolve` gives you the right address there too, but hopwalk logs the warning `ADAPTER_REGISTERED_LATE` once. You can ignore it if your adapter is in the right place.

Don't use `request.ip`. Leave Fastify's own [`trustProxy`](https://fastify.dev/docs/latest/Reference/Server/#trustproxy) off as well, unless you need it for something else, such as `request.hostname`. If `trustProxy` trusts every proxy, `request.ip` is whatever the visitor writes. If it is a number, `request.ip` is your proxy's address, since Fastify [no longer counts proxies](https://github.com/advisories/GHSA-3m5p-2c4r-xxw2). hopwalk warns you about both.

## Express

```sh
pnpm add hopwalk @hopwalk/adapter-express
```

Express works the same way, with a middleware:

```ts
import express from "express";
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { expressAdapter } from "@hopwalk/adapter-express";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});
const hopwalkExpress = expressAdapter(hopwalk);

const app = express();
app.use(hopwalkExpress); // before the routes

app.get("/", (req, res) => {
  const { visitor } = hopwalkExpress.resolve(req);
  res.json({ ip: visitor?.ip ?? "unknown" });
});

app.listen(3000);
```

Don't use `req.ip` here either. hopwalk warns you if `trust proxy` trusts every proxy, or a number of them, because Express then never checks who connects.

## Node's own server

```sh
pnpm add hopwalk @hopwalk/adapter-node
```

`nodeInput` reads Node's request, and there is nothing to register. Call it before you wait for anything, because Node forgets the visitor's address once they disconnect:

```ts
import { createServer } from "node:http";
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { nodeInput } from "@hopwalk/adapter-node";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

createServer((req, res) => {
  const { visitor } = hopwalk.resolve(nodeInput(req));
  res.end(visitor?.ip ?? "unknown");
}).listen(3000);
```

The same works in a framework that hands you Node's request, with `nodeInput(ctx.req)` in [Koa](https://github.com/koajs/koa/blob/master/docs/api/context.md#ctxreq) and `nodeInput(c.env.incoming)` in [Hono on Node](https://hono.dev/docs/getting-started/nodejs#access-the-raw-node-js-apis).

## Health checks

Your platform calls your app to see if it is still up. Those requests have no visitor, and often they don't come through your proxies either, so leave out their route wherever you need an address. The hook under [Fastify](#fastify) does that for the log. Do the same with anything else that runs on every request, such as a rate limit.

## Routes in several files

Give the adapter a file of its own. If it stands in the file that creates the app, that file and your routes have to import each other.

```ts
// hopwalk.ts
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

export const hopwalkFastify = fastifyAdapter(hopwalk);
```

A file with routes imports it from there:

```ts
// routes.ts
import type { FastifyInstance } from "fastify";
import { hopwalkFastify } from "./hopwalk.js";

export async function routes(app: FastifyInstance) {
  app.get("/", (request) => {
    const { visitor } = hopwalkFastify.resolve(request);
    return { ip: visitor?.ip ?? "unknown" };
  });
}
```

So does the file that creates the app, which registers `hopwalkFastify` before `routes`. In Express it is the same with `expressAdapter`.

## Put the address on the request

hopwalk doesn't add the visitor to the request. If you want to read the address there, add it yourself, right after the adapter and under a name that nothing else in your app uses. In Fastify you [decorate the request](https://fastify.dev/docs/latest/Reference/Decorators/):

```ts
import Fastify from "fastify";
import { Hopwalk } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

declare module "fastify" {
  interface FastifyRequest {
    visitorIp: string | undefined;
  }
}

const hopwalk = new Hopwalk(); // with your own settings
const hopwalkFastify = fastifyAdapter(hopwalk);

const app = Fastify();
await app.register(hopwalkFastify);

app.decorateRequest("visitorIp", undefined);
app.addHook("onRequest", async (request) => {
  request.visitorIp = hopwalkFastify.resolve(request).visitor?.ip;
});

app.get("/", (request) => ({ ip: request.visitorIp ?? "unknown" }));
```

In Express, a middleware does it:

```ts
import express from "express";
import { Hopwalk } from "hopwalk";
import { expressAdapter } from "@hopwalk/adapter-express";

declare global {
  namespace Express {
    interface Request {
      visitorIp?: string | undefined;
    }
  }
}

const hopwalk = new Hopwalk(); // with your own settings
const hopwalkExpress = expressAdapter(hopwalk);

const app = express();
app.use(hopwalkExpress, (req, _res, next) => {
  req.visitorIp = hopwalkExpress.resolve(req).visitor?.ip;
  next();
});

app.get("/", (req, res) => {
  res.json({ ip: req.visitorIp ?? "unknown" });
});
```

The part that starts with `declare` tells TypeScript about the new property.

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

## AWS Lambda, Vercel and Cloudflare Workers

These platforms call your code with a request, so there is nothing to register. Choose your setup has a complete example for each: [AWS Lambda](choose-your-setup.md#aws-lambda), [Vercel](choose-your-setup.md#vercel) and [Cloudflare Workers](choose-your-setup.md#cloudflare-workers).

## Any other server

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

### Write an adapter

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

If your framework has a proxy setting of its own, let hopwalk warn people about it. Two more functions of `createAdapter` answer how it is set: `trustsEveryProxy` returns `true` when the framework believes everyone, and `countsProxies` when it trusts a number of proxies without checking who connects. Both get the first request.

### Pass on a PROXY protocol address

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
