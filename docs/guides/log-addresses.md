# Log addresses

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

If your logs use OpenTelemetry's names for these addresses, add them beside hopwalk's fields:

```ts
import type { ClientAddress } from "hopwalk";

export function openTelemetryFields(result: ClientAddress) {
  return {
    ...result.logFields(),
    "client.address": result.visitor?.ip ?? result.connection.ip,
    "network.peer.address": result.connection.ip,
  };
}
```

[`client.address`](https://opentelemetry.io/docs/specs/semconv/registry/attributes/client/#client-address) is the visitor, or whoever connected when nobody knows the visitor. [`network.peer.address`](https://opentelemetry.io/docs/specs/semconv/registry/attributes/network/#network-peer-address) is always whoever connected, usually your proxy. Don't use `clientIp` for the first one, because after a failed check a stranger can have made it up. If you shorten the address as shown below, shorten these two as well.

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

morgan, pino-http and tools such as Sentry don't ask hopwalk, and look for an address themselves. [Give other tools the address](give-other-tools-the-address.md) shows how to change that.
