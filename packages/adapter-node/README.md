# @hopwalk/adapter-node

This package reads a request of Node's own HTTP server for [hopwalk](https://github.com/Gamote/hopwalk#readme), which finds the real IP address of a visitor behind proxies, load balancers or CDNs. It also works with frameworks that hand you Node's request, such as Koa. For Fastify and Express there are packages of their own.

```sh
pnpm add hopwalk @hopwalk/adapter-node
```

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

The example assumes one load balancer in front of the app. [Choose your setup](https://github.com/Gamote/hopwalk/blob/main/docs/setups/README.md) has the settings for other proxies, and the page on [Node's own server](https://github.com/Gamote/hopwalk/blob/main/docs/frameworks/node.md) tells you more about `nodeInput`.
