# Elysia

This page is for [Elysia](https://elysiajs.com) on Bun. [Node](#on-node) differs in one line.

```sh
pnpm add hopwalk
```

With Bun's own tool it is `bun add hopwalk`. Ask hopwalk in [`derive`](https://elysiajs.com/essential/life-cycle.html#derive), and every route after it has the answer:

```ts
import { Elysia } from "elysia";
import { Assurance, ConnectionKind, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

new Elysia()
  .derive(({ request, server }) => ({
    result: hopwalk.resolve({
      connection: { kind: ConnectionKind.TCP, address: server?.requestIP(request)?.address },
      headers: request.headers,
    }),
  }))
  .get("/", ({ result }) => result.visitor?.ip ?? "unknown")
  .listen(3000);
```

`visitor` is `undefined` when a check failed, or when hopwalk isn't as sure of the address as [`minimumAssurance`](../reference/settings.md#minimumassurance) asks for. So decide what your route does without an address. Someone who hangs up right after sending their request may have none either, because Bun forgets it then. With `aot: false`, Elysia passes on no `server`, and nobody has an address.

If you put `derive` into a plugin of its own, give it [a scope](https://elysiajs.com/essential/plugin.html#scope), as in `.derive({ as: "scoped" }, ...)`. Otherwise only the routes inside that plugin have a `result`.

## Let only some addresses in

[A list of addresses](../guides/allow-or-block-addresses.md) goes into a `group`, in front of the routes that it protects:

```ts
import { Elysia } from "elysia";
import { Assurance, ConnectionKind, Hopwalk, ipRanges, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "load-balancer",
      trust: ipRanges(["10.10.0.0/16"], {
        exclusive: "the firewall lets only the load balancer in",
      }),
      reads: { forwardedFor: 1 },
      edge: true,
    }),
  ],
});
const office = ipRanges(["198.51.100.0/24"]);

new Elysia()
  .derive(({ request, server }) => ({
    result: hopwalk.resolve({
      connection: { kind: ConnectionKind.TCP, address: server?.requestIP(request)?.address },
      headers: request.headers,
    }),
  }))
  .get("/", () => "for everyone")
  .group("/admin", (admin) =>
    admin
      .onBeforeHandle(({ result, status }) => {
        const visitor = result.clientWith({ minimumAssurance: Assurance.STRONG });
        if (visitor !== undefined && office.has(visitor.ip)) return;
        console.warn(result.logFields());
        return status(403, "Forbidden");
      })
      .get("/", () => "only for the office"),
  )
  .listen(3000);
```

The list covers what you write into the group after it, WebSockets included. To protect the whole app, write the same `.onBeforeHandle(...)` right after `derive`, before every route and plugin. A hook in Elysia counts only for what comes after it, so below your routes it protects nothing.

## On Node

With [`@elysiajs/node`](https://elysiajs.com/integrations/node.html) there is no `server`. Install `@hopwalk/adapter-node` as well, and read Node's request, which Elysia's types don't know:

```ts
import { node } from "@elysiajs/node";
import { type NodeRequestLike, nodeInput } from "@hopwalk/adapter-node";
import { Elysia } from "elysia";
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

type NodeRequest = Request & {
  readonly runtime: { readonly node: { readonly req: NodeRequestLike } };
};

new Elysia({ adapter: node() })
  .derive(({ request }) => ({
    result: hopwalk.resolve(nodeInput((request as NodeRequest).runtime.node.req)),
  }))
  .get("/", ({ result }) => result.visitor?.ip ?? "unknown")
  .listen(3000);
```

## Where to go next

- [Choose your setup](../setups/README.md) has the settings for what stands in front of your app.
- [Limit requests](../guides/limit-requests.md) explains the key for a rate limit. In `elysia-rate-limit` it goes into `generator`. Take [the version that fits your Elysia](https://github.com/rayriffy/elysia-rate-limit#compatibility).
- [http or https](../guides/http-or-https.md) is for a proxy with the certificate.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
