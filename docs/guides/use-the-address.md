# Use the address

This page shows how to limit, let in, block and log visitors by their address. Whenever your app decides something by the address, choose how strong it has to be and what happens when there is none:

| For           | Strength | When there is no visitor                   |
| ------------- | -------- | ------------------------------------------ |
| a rate limit  | `WEAK`   | count by the last address that is believed |
| an allow-list | `STRONG` | refuse                                     |
| a block list  | `WEAK`   | refuse                                     |

Never fall back to `request.ip`, because that skips every check that hopwalk made.

## Limit requests

```sh
pnpm add @fastify/rate-limit
```

[`@fastify/rate-limit`](https://github.com/fastify/fastify-rate-limit) counts requests by a key, and `rateLimitKey()` gives it the right one:

```ts
import rateLimit from "@fastify/rate-limit";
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
  keyGenerator: (request) => hopwalkFastify.resolve(request).rateLimitKey(),
});

app.get("/", (request) => {
  const { visitor } = hopwalkFastify.resolve(request);
  return `hello ${visitor?.ip ?? "stranger"}`;
});
app.get("/health", { config: { rateLimit: false } }, () => "ok");
```

[`express-rate-limit`](https://github.com/express-rate-limit/express-rate-limit) takes the same line, `keyGenerator: (req) => hopwalkExpress.resolve(req).rateLimitKey()`.

A request always gets a key, also when it has no visitor:

| Who sends the request                       | The key                                 |
| ------------------------------------------- | --------------------------------------- |
| a visitor                                   | their address                           |
| someone who went around one of your proxies | the address that connected in its place |
| someone whose address hopwalk can't tell    | the address that connected to your app  |

So whoever goes around a proxy never uses up a visitor's limit. In the last row nobody can choose their key either, but they all share one. Health checks belong there too, which is why the health route has no limit. The same happens to every visitor of a proxy whose address isn't in `trust` yet, until you add it.

A home has at least a whole `/64` network of IPv6 addresses, so one visitor could use a new address for every request. That is why the key of an IPv6 address is its network, such as `2001:db8:1:2::/64`. Many homes [have a `/56`](https://www.ripe.net/publications/docs/ripe-690/), which is 256 of these networks. If someone uses that against you, write `rateLimitKey({ ipv6: 56 })`. Phones often have a single `/64` each, so up to 256 of them would then share a limit. A [wrong size](../reference/result.md#ratelimitkey) never stops a request.

Your limiter may have a list of its own for addresses without a limit, such as `allowList` in `@fastify/rate-limit`. It compares them with the key, so write an IPv6 network there in the form above.

Behind a CDN, someone with an account there may get around a limit on a `WEAK` address. If that matters to you, [make the address `STRONG`](choose-your-setup.md#make-cloudflares-address-strong) first.

## Let only some addresses in

Here only the office may open `/admin`:

```ts
import Fastify from "fastify";
import { Hopwalk, ipRanges, proxy } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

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
const hopwalkFastify = fastifyAdapter(hopwalk);
const officeOnly = hopwalkFastify.allowOnly(["198.51.100.0/24", "2001:db8:1::/48"]);

const app = Fastify({ logger: true });
await app.register(hopwalkFastify);

app.get("/", (request) => {
  const { visitor } = hopwalkFastify.resolve(request);
  return `hello ${visitor?.ip ?? "stranger"}`;
});
app.get("/admin", { onRequest: officeOnly }, () => "only for the office");
```

Everybody else gets the status 403 and the word "Forbidden". Your log gets an `AccessRefusedError` with [the reason](../reference/codes.md#refused-requests) and the address, so you can tell a stranger from a mistake in your settings. To protect the whole app, write `app.addHook("onRequest", officeOnly)` instead.

In Express, `allowOnly` gives you a middleware. Put it before the routes that it protects, as in `app.use("/admin", hopwalkExpress.allowOnly(["198.51.100.0/24"]))`, because Express goes through them in order. Outside production, Express also shows the reason to the visitor.

`allowOnly` lets in only a `STRONG` address, whatever `minimumAssurance` in your settings says, because somebody may have made up a `WEAK` one. If your settings can't give a `STRONG` address, your app doesn't start, and the error names the proxies that are the cause. You can then [make their addresses `STRONG`](../reference/settings.md#what-trust-takes). If the list protects nothing important, you can also accept the risk and write `allowOnly(list, { minimumAssurance: Assurance.WEAK })`.

Two mistakes with a proxy can open such a list to the wrong people, and hopwalk can't always see them:

- You forgot a proxy in your settings, so every visitor seems to have its private address. `edge: true` on the outermost proxy [refuses that address](../how-it-works.md#a-proxy-missing-from-your-settings).
- The proxy passes on the header that the visitor sent. [One request with a made-up address](testing.md#after-you-deploy) shows whether yours does.

Without an adapter, as on AWS Lambda, ask for the visitor with `clientWith({ minimumAssurance: Assurance.STRONG })`. Refuse the request when there is none, or when the address isn't in [your set](../reference/settings.md#ipranges).

## Keep some addresses out

`allowAllExcept` works the other way round. It refuses the addresses in the list, and also every request without a visitor. Otherwise somebody you blocked could get in by going around your proxy.

A health check has no visitor either, so keep its route out of reach of the list. In Fastify, a hook inside `register` counts only for the routes in there:

```ts
import Fastify from "fastify";
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "load-balancer",
      trust: ["10.10.0.0/16"],
      reads: { forwardedFor: 1 },
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
const hopwalkFastify = fastifyAdapter(hopwalk);

const app = Fastify({ logger: true });
await app.register(hopwalkFastify);

app.get("/health", () => "ok");
await app.register(async (site) => {
  site.addHook("onRequest", hopwalkFastify.allowAllExcept(["203.0.113.0/24"]));
  site.get("/", (request) => {
    const { visitor } = hopwalkFastify.resolve(request);
    return `hello ${visitor?.ip ?? "stranger"}`;
  });
});
```

In Express, put the health route before `app.use(hopwalkExpress.allowAllExcept(["203.0.113.0/24"]))`.

A `WEAK` address is enough to refuse somebody. Behind a CDN, though, someone with an account there may be able to choose an address that isn't in your list, as with [a rate limit](#limit-requests).

When a visitor connects to your app directly and their IPv4 address arrives inside an IPv6 one, as in `64:ff9b::203.0.113.7`, it counts as that IPv4 address in both lists. hopwalk doesn't take such an address from a proxy.

These lists stay as they are while your app runs, apart from a [CDN's list that you replace](choose-your-setup.md#keep-a-cdns-list-up-to-date). If your app decides itself whom to block, keep the addresses in a `Set` and ask it in a hook of your own. This one imports the adapter from [a file of its own](frameworks.md#routes-in-several-files):

```ts
import type { FastifyReply, FastifyRequest } from "fastify";
import { ipNetwork } from "hopwalk";
import { hopwalkFastify } from "./hopwalk.js";

const sizes = { ipv4: 32, ipv6: 64 };
const blocked = new Set<string | undefined>();

export function block(ip: string) {
  blocked.add(ipNetwork(ip, sizes));
}

export async function notBlocked(request: FastifyRequest, reply: FastifyReply) {
  const { visitor } = hopwalkFastify.resolve(request);
  if (visitor === undefined || blocked.has(ipNetwork(visitor.ip, sizes))) {
    return reply.code(403).send({ error: "Forbidden" });
  }
}
```

`ipNetwork` makes one entry out of all the IPv6 addresses that [one visitor can use](#limit-requests). Take the addresses that you block from `visitor`, and never from a log.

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

If you pick only some of these fields, keep `fullyTrusted`. After a failed check `clientIp` can be the address of a proxy, or one that a stranger made up, and this field is how you tell. So never block an address only because `clientIp` in your log says so. Whoever wrote it there could make you block somebody else.

The `anomalies` are worth an alert. Their [codes](../reference/codes.md#anomalies) tell you when requests go around a proxy, or when a proxy changed. Scanners always cause a few, so watch for a sudden rise rather than for single ones. When `HEADER_WITHOUT_ITS_PROXY` rises, [check the address](troubleshooting.md#header_without_its_proxy) before you change a setting.

Remember that an IP address can be [personal data](https://commission.europa.eu/law/law-topic/data-protection/data-protection-explained_en), and keep it only as long as you need it. Often its network is enough for a log, and `ipNetwork` gives you that:

```ts
import { type ClientAddress, ipNetwork } from "hopwalk";

export function shortLogFields(result: ClientAddress) {
  const fields = result.logFields();
  return { ...fields, clientIp: ipNetwork(fields.clientIp, { ipv4: 24, ipv6: 48 }) };
}
```

`203.0.113.7` becomes `203.0.113.0/24`, and `2001:db8:1:2::7` becomes `2001:db8:1::/48`. If a size comes from outside your code, such as an environment variable, call `ipNetwork` with it once when your app starts, so that a mistake stops the app there and no visitor sees an error.

Look at what else your app logs then. Fastify's own line for each request has the whole address of the connection as `remoteAddress`, and its [`logController`](https://fastify.dev/docs/latest/Reference/Server/#logcontroller) turns that line off. The line about a request that a list refused has the whole address too. So has [`explain()`](../reference/result.md#explain), so use it to find a mistake and not for every request.
