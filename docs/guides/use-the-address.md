# Use the address

This page shows how to limit, let in, block and log visitors by their address. Whenever your app decides something by the address, take it from `visitor` or `clientWith`, and choose what happens when there is none:

| For           | Strength | When there is no address          |
| ------------- | -------- | --------------------------------- |
| a rate limit  | `WEAK`   | count by the connection's address |
| an allow-list | `STRONG` | refuse                            |
| a block list  | `WEAK`   | refuse                            |

Falling back to `request.ip` would skip every check that hopwalk made, so don't do that. The rate limit below uses the connection's address only as a key of its own, and never as the visitor.

## Limit requests

```sh
pnpm add @fastify/rate-limit
```

[`@fastify/rate-limit`](https://github.com/fastify/fastify-rate-limit) counts requests by a key, and here hopwalk chooses it:

```ts
import rateLimit, { normalizeIP } from "@fastify/rate-limit";
import Fastify from "fastify";
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});
const hopwalkFastify = fastifyAdapter(hopwalk);

const app = Fastify();
await app.register(hopwalkFastify);
await app.register(rateLimit, {
  max: 100,
  timeWindow: "1 minute",
  keyGenerator: (request) => {
    const { visitor, connection } = hopwalkFastify.resolve(request);
    if (visitor !== undefined) return normalizeIP(visitor.ip, 64);
    return `direct:${normalizeIP(connection.ip ?? "unknown", 64)}`;
  },
});

app.get("/", () => "hello");
app.get("/health", { config: { rateLimit: false } }, () => "ok");
```

A home usually gets a whole `/64` network of IPv6 addresses, so one visitor can use a new address for every request. `normalizeIP(ip, 64)` gives all of them the same key, and leaves IPv4 addresses as they are.

A request without a visitor is counted by the address that it connected from. Someone who goes around your proxy then uses up only their own limit. With one key for all of these requests, they could use up everybody's, and with no limit at all, going around the proxy would be a way out of it. The `direct:` in front keeps these keys apart from those of real visitors.

With two proxies, someone who goes around only the outer one still connects through the inner one. They share a limit with every other request that has no visitor and comes from there. The same happens to the visitors of a proxy whose address isn't in `trust` yet, until you add it. The health route has no limit at all, because [health checks](frameworks.md#health-checks) have no visitor and would use up the limit that those requests share.

Behind a CDN, someone with an account there may get around a limit on a `WEAK` address. If that matters to you, [make the address `STRONG`](choose-your-setup.md#make-cloudflares-address-strong) first.

## Let only some addresses in

Here only the office may open `/admin`:

```ts
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { Assurance, Hopwalk, ipRanges, proxy } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "load-balancer",
      trust: ipRanges(["10.10.0.0/16"], {
        exclusive: "the firewall lets only the load balancer in",
      }),
      reads: { forwardedFor: 1 },
    }),
  ],
});
const hopwalkFastify = fastifyAdapter(hopwalk);
const office = ipRanges(["198.51.100.0/24", "2001:db8:1::/48"]);

const app = Fastify();
await app.register(hopwalkFastify);

async function officeOnly(request: FastifyRequest, reply: FastifyReply) {
  const result = hopwalkFastify.resolve(request);
  const visitor = result.clientWith({ minimumAssurance: Assurance.STRONG });
  if (visitor === undefined || !office.has(visitor.ip)) {
    return reply.code(403).send({ error: "Forbidden" });
  }
}

app.get("/", () => "open to everyone");
app.get("/admin", { onRequest: officeOnly }, () => "only for the office");
```

To protect the whole app instead, write `app.addHook("onRequest", officeOnly)` before your routes.

Ask for `STRONG` here, so that nobody can make up an address from your office. `clientWith` asks for it on the spot, whatever `minimumAssurance` in your settings says. So this check stays safe when somebody writes `WEAK` there for a rate limit. Your settings must be able to give a `STRONG` address for this to work, and `hopwalk.describeSettings()` says whether they can. If not, nobody gets in and hopwalk logs a warning.

To let in everyone except a few addresses, turn the check around. Keep refusing requests without an address, or a blocked visitor could get in by going around your proxy.

## Log

`logFields()` returns plain values for your logger. In a Fastify route, write `request.log.info(hopwalkFastify.resolve(request).logFields())`. This example makes up a request, to show what you get:

```ts
import { ConnectionKind, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
});

const result = hopwalk.resolve({
  connection: { kind: ConnectionKind.TCP, address: "10.10.3.21" },
  headers: new Headers({ "x-forwarded-for": "203.0.113.7" }),
});
console.log(JSON.stringify(result.logFields()));
```

```json
{
  "clientIp": "203.0.113.7",
  "clientVia": "load-balancer",
  "clientAssurance": "WEAK",
  "fullyTrusted": true,
  "infrastructure": false,
  "anomalies": [],
  "anomaliesDropped": 0
}
```

If you pick only some of these fields, keep `fullyTrusted`. After a failed check `clientIp` can be the address of a proxy, and this field is how you tell.

The `anomalies` are worth an alert. Their [codes](../reference/codes.md#anomalies) tell you when requests go around a proxy, or when a proxy changed. Scanners always cause a few, so watch for a sudden rise rather than for single ones. When `HEADER_WITHOUT_ITS_PROXY` rises, [check the address](troubleshooting.md#header_without_its_proxy) before you change a setting.

Remember that an IP address can be [personal data](https://commission.europa.eu/law/law-topic/data-protection/data-protection-explained_en), and keep it only as long as you need it.
