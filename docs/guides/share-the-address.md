# Share the address in your app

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
