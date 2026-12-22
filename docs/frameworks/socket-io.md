# Socket.IO

```sh
pnpm add hopwalk @hopwalk/adapter-node
```

Socket.IO keeps the request that opened a connection in `socket.request`. It is Node's own, so `nodeInput` reads it:

```ts
import { nodeInput } from "@hopwalk/adapter-node";
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { Server } from "socket.io";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

const io = new Server(3000);
io.on("connection", (socket) => {
  const { visitor } = hopwalk.resolve(nodeInput(socket.request));
  socket.emit("hello", visitor?.ip ?? "unknown");
});
```

`visitor` is `undefined` when a check failed, or when hopwalk isn't as sure of the address as [`minimumAssurance`](../reference/settings.md#minimumassurance) asks for. Keep the result for the messages that come later.

Don't use `socket.handshake.address`. Behind a proxy it is the proxy's own.

If nginx is in front, the `location` for Socket.IO has [lines of its own](https://socket.io/docs/v4/reverse-proxy/) for `Upgrade` and `Connection`. Keep the line for `X-Forwarded-For` among them, even if you have it further up. Without it, [the visitor chooses the address](../setups/nginx.md).

## Let only some addresses in

[A list](../guides/allow-or-block-addresses.md) in Express or Koa never sees Socket.IO's requests. Ask in [`io.engine.use`](https://socket.io/docs/v4/middlewares/#compatibility-with-express-middleware), which sees all of them:

```ts
import type { IncomingMessage } from "node:http";
import { nodeInput } from "@hopwalk/adapter-node";
import { Assurance, Hopwalk, ipRanges, proxy } from "hopwalk";
import { Server } from "socket.io";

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

const io = new Server(3000);
io.engine.use((req: IncomingMessage, _res: unknown, next: (error?: Error) => void) => {
  const result = hopwalk.resolve(nodeInput(req));
  const visitor = result.clientWith({ minimumAssurance: Assurance.STRONG });
  if (visitor !== undefined && office.has(visitor.ip)) return next();
  console.warn(result.logFields());
  next(new Error("Forbidden"));
});
io.on("connection", (socket) => {
  socket.emit("hello", "only for the office");
});
```

Socket.IO answers a stranger with the status 400. Don't put the list into `io.use`: that covers only the main namespace, and the others stay open.

An open WebSocket sends no further requests. So someone who is connected stays connected, also when you take their address off the list.

## Where to go next

- [Choose your setup](../setups/README.md) has the settings for what stands in front of your app.
- [Limit requests](../guides/limit-requests.md) explains the key for a rate limit. Take it when the connection opens, with `result.rateLimitKey()`, and count the messages with it as well.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
