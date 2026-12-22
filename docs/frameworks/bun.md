# Bun's own server

This page is for [`Bun.serve`](https://bun.com/docs/runtime/http/server) without a framework. For Hono on Bun, see [Hono](hono.md).

```sh
pnpm add hopwalk
```

With Bun's own tool it is `bun add hopwalk`. There is nothing to register. Hand hopwalk what Bun knows about the request:

```ts
import { Assurance, ConnectionKind, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

Bun.serve({
  port: 3000,
  fetch(request, server) {
    const { visitor } = hopwalk.resolve({
      connection: { kind: ConnectionKind.TCP, address: server.requestIP(request)?.address },
      headers: request.headers,
      protocol: server.url.protocol === "https:" ? "https" : "http",
    });
    return new Response(visitor?.ip ?? "unknown");
  },
});
```

`visitor` is `undefined` when a check failed, or when hopwalk isn't as sure of the address as [`minimumAssurance`](../reference/settings.md#minimumassurance) asks for. So decide what your app does without an address.

Ask before the first `await`, because Bun forgets the address once the visitor disconnects. Ask with the request that Bun gave you, too. For a copy, such as `new Request(request)`, `requestIP` knows no address, and nobody has a `visitor`.

If your server listens on a Unix socket, there is no address to ask for. Write `connection: { kind: ConnectionKind.UNIX_SOCKET }` then, and leave out `protocol`.

## Where to go next

- [Choose your setup](../setups/README.md) has the settings for what stands in front of your app.
- [Limit requests](../guides/limit-requests.md) explains the key for a rate limit.
- [Allow or block addresses](../guides/allow-or-block-addresses.md) says how to check a list without an adapter.
- [http or https](../guides/http-or-https.md) is for a proxy with the certificate.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
