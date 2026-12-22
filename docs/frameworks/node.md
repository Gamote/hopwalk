# Node's own server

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
