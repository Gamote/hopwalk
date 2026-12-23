# @hopwalk/adapter-express

This package connects [hopwalk](https://github.com/Gamote/hopwalk#readme) to Express, so your routes can ask for the real IP address of a visitor behind proxies, load balancers or CDNs. It works with Express 4 and 5, from 4.6 on.

```sh
pnpm add hopwalk @hopwalk/adapter-express
```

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

The example assumes one load balancer in front of the app. [Choose your setup](https://github.com/Gamote/hopwalk/blob/main/docs/setups/README.md) has the settings for other proxies, and the page on [Express](https://github.com/Gamote/hopwalk/blob/main/docs/frameworks/express.md) tells you more about this adapter.
