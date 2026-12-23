# @hopwalk/adapter-hono

This package connects [hopwalk](https://github.com/Gamote/hopwalk#readme) to Hono, on Node, Bun and Deno, so your routes can ask for the real IP address of a visitor behind proxies, load balancers or CDNs. It works with Hono 4 and 5, from 4.1 on.

```sh
pnpm add hopwalk @hopwalk/adapter-hono
```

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

serve(app); // on Bun: export default app, on Deno: Deno.serve(app.fetch)
```

The example assumes one load balancer in front of the app. [Choose your setup](https://github.com/Gamote/hopwalk/blob/main/docs/setups/README.md) has the settings for other proxies, and the page on [Hono](https://github.com/Gamote/hopwalk/blob/main/docs/frameworks/hono.md) tells you more about this adapter.
