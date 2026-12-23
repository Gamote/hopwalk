# @hopwalk/adapter-fastify

This package connects [hopwalk](https://github.com/Gamote/hopwalk#readme) to Fastify, so your routes can ask for the real IP address of a visitor behind proxies, load balancers or CDNs. It works with Fastify 4 and 5.

```sh
pnpm add hopwalk @hopwalk/adapter-fastify
```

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
await app.register(hopwalkFastify); // before the routes

app.get("/", (request) => {
  const { visitor } = hopwalkFastify.resolve(request);
  return { ip: visitor?.ip ?? "unknown" };
});

await app.listen({ port: 3000 });
```

The example assumes one load balancer in front of the app. [Choose your setup](https://github.com/Gamote/hopwalk/blob/main/docs/setups/README.md) has the settings for other proxies, and the page on [Fastify](https://github.com/Gamote/hopwalk/blob/main/docs/frameworks/fastify.md) tells you more about this adapter.
