# Express

```sh
pnpm add hopwalk @hopwalk/adapter-express
```

In Express, the adapter is a middleware:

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

Don't use `req.ip`. hopwalk warns you if `trust proxy` trusts every proxy, or a number of them, because Express then never checks who connects. If your app uses `trust proxy` today, [Switch to hopwalk](../guides/switch-to-hopwalk.md) shows how to replace it step by step.
