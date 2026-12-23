# @hopwalk/adapter-koa

This package connects [hopwalk](https://github.com/Gamote/hopwalk#readme) to Koa, so your app can ask for the real IP address of a visitor behind proxies, load balancers or CDNs. It works with Koa 2 and 3, from 2.5.2 on.

```sh
pnpm add hopwalk @hopwalk/adapter-koa
```

```ts
import Koa from "koa";
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { koaAdapter } from "@hopwalk/adapter-koa";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});
const hopwalkKoa = koaAdapter(hopwalk);

const app = new Koa();
app.use(hopwalkKoa); // before everything else

app.use((ctx) => {
  const { visitor } = hopwalkKoa.resolve(ctx);
  ctx.body = { ip: visitor?.ip ?? "unknown" };
});

app.listen(3000);
```

The example assumes one load balancer in front of the app. [Choose your setup](https://github.com/Gamote/hopwalk/blob/main/docs/setups/README.md) has the settings for other proxies, and the page on [Koa](https://github.com/Gamote/hopwalk/blob/main/docs/frameworks/koa.md) tells you more about this adapter.
