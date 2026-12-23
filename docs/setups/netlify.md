# Netlify

Netlify hands your code the visitor's address, both in a function and on [Netlify Server](#netlify-server). It is `WEAK`, as on every platform that calls your code.

## A function

```ts
import { Assurance, ConnectionKind, Hopwalk } from "hopwalk";

const hopwalk = new Hopwalk({ minimumAssurance: Assurance.WEAK });

export default (request: Request, context: { readonly ip: string }) => {
  const { visitor } = hopwalk.resolve({
    connection: { kind: ConnectionKind.PLATFORM, name: "netlify", address: context.ip },
    headers: request.headers,
  });
  return new Response(visitor?.ip ?? "unknown");
};
```

[`context.ip`](https://docs.netlify.com/build/functions/api/#ip) is the visitor's address. If it is empty, there is no visitor, and the stop reason is [`NO_CONNECTION`](../guides/troubleshooting.md#no_connection).

## Netlify Server

[Netlify Server](https://docs.netlify.com/build/server/) runs your app as a normal Node server, such as one with Fastify:

```sh
pnpm add @hopwalk/adapter-fastify @hopwalk/adapter-node
```

```ts
import Fastify from "fastify";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import { nodeInput } from "@hopwalk/adapter-node";
import { Assurance, ConnectionKind, Hopwalk } from "hopwalk";

const hopwalk = new Hopwalk({ minimumAssurance: Assurance.WEAK });
const hopwalkFastify = fastifyAdapter(hopwalk, {
  input: (request) => ({
    ...nodeInput(request),
    connection: {
      kind: ConnectionKind.PLATFORM,
      name: "netlify",
      address: request.socket.remoteAddress,
    },
    protocol: "https", // your app itself sees plain http
  }),
});

const app = Fastify();
await app.register(hopwalkFastify);

app.get("/", (request) => {
  const { visitor } = hopwalkFastify.resolve(request);
  return { ip: visitor?.ip ?? "unknown", protocol: request.protocol };
});

await app.listen({ port: Number(process.env.PORT) });
```

The adapters for [Express](../frameworks/express.md) and [Koa](../frameworks/koa.md) take the same `input`, with `req.socket` and `ctx.req.socket`.

On this server, [the address of the connection is the visitor's](https://docs.netlify.com/build/server/api/#ip), so you need no proxy in the settings. Without the `input`, hopwalk would take the visitor for somebody who connects to your app directly, and call the address `STRONG`. That is more than Netlify promises, because its code takes the address from a header and puts it there.

Netlify [sends visitors who come with `http` on to `https`](https://www.netlify.com/blog/2018/07/02/all-new-sites-on-netlify-are-https-by-default/), and then passes their requests to your app as plain `http`. Without the line with `protocol`, [`request.protocol`](../guides/http-or-https.md) would be `http` for everyone, and a redirect to `https` in your app would never end.

## Send a made-up address

These settings follow Netlify's documentation and [its published code](https://www.npmjs.com/package/@netlify/serverless-functions-api), and haven't been tried on Netlify itself. In both cases the address comes from a header of Netlify's own, `X-NF-Client-Connection-IP`. Netlify doesn't say what happens to one that a visitor sends, so send it once when your app runs there:

```sh
curl -H "X-NF-Client-Connection-IP: 192.0.2.1" https://your-app.example.com/
```

hopwalk has to give your own address. If it gives `192.0.2.1`, visitors can choose theirs, so don't rely on it before Netlify has told you how to read the real one.

Netlify [advises against another CDN in front of it](https://answers.netlify.com/t/support-guide-what-problems-could-occur-when-using-cloudflare-in-front-of-netlify/138). With one, you get the address of that CDN and not the visitor's.
