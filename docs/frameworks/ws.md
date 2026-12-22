# ws

[`ws`](https://github.com/websockets/ws) makes WebSockets on Node.

```sh
pnpm add hopwalk @hopwalk/adapter-node
```

A WebSocket starts as a request of Node's own server, and `ws` hands you that request with the connection. Ask hopwalk right there, and keep the result for the messages that come later:

```ts
import { nodeInput } from "@hopwalk/adapter-node";
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { WebSocketServer } from "ws";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

const wss = new WebSocketServer({ port: 3000 });
wss.on("connection", (ws, req) => {
  const { visitor } = hopwalk.resolve(nodeInput(req));
  ws.on("error", console.error);
  ws.on("message", () => ws.send(visitor?.ip ?? "unknown"));
});
```

`visitor` is `undefined` when a check failed, or when hopwalk isn't as sure of the address as [`minimumAssurance`](../reference/settings.md#minimumassurance) asks for. If you ask only after a wait, or when the connection closes, Node may have forgotten the address.

It is the same when `ws` shares a server with Express or Koa. Give `nodeInput` the request, and take the `hopwalk` that your adapter has. In Fastify, [`@fastify/websocket`](https://github.com/fastify/fastify-websocket) uses `ws` for you, and its routes ask [the adapter](fastify.md) like any other route.

If nginx is in front, the `location` for your WebSockets has [lines of its own](https://nginx.org/en/docs/http/websocket.html) for `Upgrade` and `Connection`. Add the line for `X-Forwarded-For` there too, even if you have it further up. Without it, [the visitor chooses the address](../setups/nginx.md).

## Let only some addresses in

[A list](../guides/allow-or-block-addresses.md) in Express or Koa never sees a WebSocket. Ask where the connection opens, in the `upgrade` event of the server:

```ts
import { createServer } from "node:http";
import { nodeInput } from "@hopwalk/adapter-node";
import { Assurance, Hopwalk, ipRanges, proxy } from "hopwalk";
import { WebSocketServer } from "ws";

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

const wss = new WebSocketServer({ noServer: true });
wss.on("connection", (ws) => {
  ws.on("error", console.error);
  ws.send("only for the office");
});

const server = createServer((_req, res) => {
  res.writeHead(426).end(); // only WebSockets here
});
server.on("upgrade", (req, socket, head) => {
  socket.on("error", () => socket.destroy());
  const result = hopwalk.resolve(nodeInput(req));
  const visitor = result.clientWith({ minimumAssurance: Assurance.STRONG });
  if (visitor === undefined || !office.has(visitor.ip)) {
    console.warn(result.logFields());
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n", () => socket.destroy());
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});
server.listen(3000);
```

Keep both lines with `"error"`. Without the one on `socket`, a refused visitor who hangs up ends your app. Without the one on `ws`, a single broken message does. The `destroy()` after the answer closes the connection of someone who never hangs up.

The list is asked once, when the connection opens. Someone who is connected stays connected, also when you take their address off the list.

## Where to go next

- [Choose your setup](../setups/README.md) has the settings for what stands in front of your app.
- [Limit requests](../guides/limit-requests.md) explains the key for a rate limit. Take it when the connection opens, with `result.rateLimitKey()`, and count the messages with it as well.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
