# Deno's own server

This page is for [`Deno.serve`](https://docs.deno.com/api/deno/~/Deno.serve) on your own server, without a framework. For Hono on Deno, see [Hono](hono.md).

```sh
pnpm add hopwalk
```

With Deno's own tool it is `deno add npm:hopwalk`. There is nothing to register. Hand hopwalk what Deno knows about the request:

```ts
import { Assurance, ConnectionKind, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

Deno.serve({ port: 3000 }, (request, info) => {
  const { visitor } = hopwalk.resolve({
    connection: { kind: ConnectionKind.TCP, address: info.remoteAddr.hostname },
    headers: request.headers,
  });
  return new Response(visitor?.ip ?? "unknown");
});
```

`visitor` is `undefined` when a check failed, or when hopwalk isn't as sure of the address as [`minimumAssurance`](../reference/settings.md#minimumassurance) asks for. So decide what your app does without an address.

If your server listens on a Unix socket, there is no address to ask for. Write `connection: { kind: ConnectionKind.UNIX_SOCKET }` then.

## http or https

Behind a proxy with the certificate, name its header in your settings, as [http or https](../guides/http-or-https.md) shows. `protocol` in the result is then right.

If Deno has the certificate itself, add `protocol: "https"` beside `headers`. Don't take it from `request.url`, because a visitor can write `http` or `https` there as they like.

## Where to go next

- [Choose your setup](../setups/README.md) has the settings for what stands in front of your app.
- [Limit requests](../guides/limit-requests.md) explains the key for a rate limit.
- [Allow or block addresses](../guides/allow-or-block-addresses.md) says how to check a list without an adapter.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
