# hopwalk

[![npm version](https://img.shields.io/npm/v/hopwalk.svg)](https://www.npmjs.com/package/hopwalk) [![license](https://img.shields.io/npm/l/hopwalk.svg)](https://github.com/Gamote/hopwalk/blob/main/LICENSE)

hopwalk finds the real IP address of a visitor when your app runs behind proxies, load balancers or CDNs such as Cloudflare.

Behind a proxy, every request seems to come from the proxy itself. The visitor's address arrives in a header such as `X-Forwarded-For`, but visitors can send that header too, with any address they like. So you tell hopwalk which proxies stand in front of your app, and it believes a header only after checking that the request really came through them.

## Install

For a Fastify app, you need the core and the Fastify adapter. With Express the second one is `@hopwalk/adapter-express`, and [Frameworks](https://github.com/Gamote/hopwalk/blob/main/docs/frameworks/README.md) covers the others.

```sh
pnpm add hopwalk @hopwalk/adapter-fastify
```

## Example

This app runs behind one load balancer:

```ts
import Fastify from "fastify";
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "load-balancer",
      trust: ["10.10.0.0/16"], // an example: put the network of your load balancer here
      reads: { forwardedFor: 1 }, // it adds one address to X-Forwarded-For
    }),
  ],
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

`10.10.0.0/16` means every address that starts with `10.10.`, which is the network of the load balancer in this example. Yours is different, and [Choose your setup](https://github.com/Gamote/hopwalk/blob/main/docs/setups/README.md#find-the-addresses-of-your-proxy) shows how to find it.

A visitor at 203.0.113.7 gets `203.0.113.7` back, even when they send a made-up `X-Forwarded-For` along. Someone who reaches the app without passing the load balancer gets `unknown`, because nothing proves what their header says.

`minimumAssurance` says how sure you need to be of the address. `WEAK` is enough for logs and ordinary rate limits. When the address lets someone in, as with an allow-list, you need `STRONG`. Leave this line out to ask for it, and give the load balancer [a `trust` that is strong enough](https://github.com/Gamote/hopwalk/blob/main/docs/reference/settings.md#what-trust-takes), or nobody gets an address. [How it works](https://github.com/Gamote/hopwalk/blob/main/docs/how-it-works.md#weak-and-strong) explains the difference.

## Documentation

- [Getting started](https://github.com/Gamote/hopwalk/blob/main/docs/getting-started.md) sets up a small app, sends it a made-up address and shows what happens
- [Choose your setup](https://github.com/Gamote/hopwalk/blob/main/docs/setups/README.md) has the settings for your own proxies, from nginx to Cloudflare
- [Comparison](https://github.com/Gamote/hopwalk/blob/main/docs/comparison.md) puts hopwalk beside Fastify, Express, Koa, h3 and other packages
- [All documentation](https://github.com/Gamote/hopwalk/blob/main/docs/README.md) lists the guides, the API reference and every package

Every app needs `hopwalk`, and most need the adapter for their framework. Cloudflare and a few others have extra packages, which the guides name where you need them. All packages run on Node 22.13 or later. None of them depends on a package from outside this project, except that the adapter for Hono needs Hono.

## Contributing

[CONTRIBUTING.md](https://github.com/Gamote/hopwalk/blob/main/CONTRIBUTING.md) explains how to set up the project. Please report security problems in private, as [SECURITY.md](https://github.com/Gamote/hopwalk/blob/main/SECURITY.md) describes.

## License

[MIT](https://github.com/Gamote/hopwalk/blob/main/LICENSE)
