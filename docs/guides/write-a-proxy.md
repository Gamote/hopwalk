# Write a proxy

If your proxy isn't in [Choose your setup](../setups/README.md), `proxy` is usually enough: you tell it which addresses to trust and which header to read. This page is for proxies that need your own code.

## Check a secret

Some proxies can send a secret with every request. Check it with `credential`:

```ts
import { createHash, timingSafeEqual } from "node:crypto";
import { credential, Hopwalk, proxy } from "hopwalk";

const secret = process.env.GATEWAY_SECRET;
if (!secret) throw new Error("GATEWAY_SECRET is missing");

const hash = (text: string) => createHash("sha256").update(text).digest();
const expected = hash(secret);

const gateway = proxy({
  name: "gateway",
  trust: credential("gateway-secret", (input) =>
    timingSafeEqual(hash(input.headers.get("x-gateway-secret") ?? ""), expected),
  ),
  reads: { header: "x-gateway-client" },
});
const hopwalk = new Hopwalk({ proxies: [gateway] });
```

The address is `STRONG`, because nobody without the secret can send one. The gateway must write `X-Gateway-Client` itself on every request, or a visitor could send that header through it.

[`timingSafeEqual`](https://nodejs.org/api/crypto.html#cryptotimingsafeequala-b) compares without revealing how much of a guess was right. It needs two values of the same length, which is why the example compares hashes.

You can check the proxy's addresses as well, with `trust: [ipRanges(["10.20.0.0/16"]), credential(...)]`. Both then have to pass.

A credential must be something that only your own proxy can send, like a secret that only the two of you know, or a client certificate made for your app. Your customer or profile ID at a CDN is no secret, and neither is a certificate that all customers of a CDN share.

## Read the address with your own code

With `defineProxy`, you write the reading yourself. Take Azure Front Door, which adds the visitor's address [to the end of `X-Forwarded-For`](https://learn.microsoft.com/en-us/azure/frontdoor/front-door-http-headers-protocol#from-the-front-door-to-the-backend). All its customers use the same addresses, so Microsoft tells you to [check your profile's ID as well](https://learn.microsoft.com/en-us/azure/frontdoor/origin-security#front-door-identifier):

```ts
import { Assurance, defineProxy, Hopwalk } from "hopwalk";

function azureFrontDoor(options: { trust: readonly string[]; profileId: string }) {
  return defineProxy({
    name: "azure-front-door",
    trust: options.trust,
    reads: { forwardedFor: 1, values: ["x-azure-fdid"] },
    reasons: ["OTHER_PROFILE"],
    edge: true,
    read: (at) =>
      at.value("x-azure-fdid") === options.profileId
        ? at.forwardedFor(1)
        : at.stop("OTHER_PROFILE"),
  });
}

const hopwalk = new Hopwalk({
  proxies: [
    azureFrontDoor({
      // the ranges that Azure lists as AzureFrontDoor.Backend
      trust: (process.env.FRONT_DOOR_RANGES ?? "").split(","),
      profileId: "a0a0a0a0-bbbb-cccc-dddd-e1e1e1e1e1e1",
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

A request from another profile gives no address, and `result.stoppedAt.reason` is `OTHER_PROFILE`. The address is `WEAK`, because the ranges are shared and the ID is no secret.

Front Door also sends a header called `X-Azure-ClientIP`, which looks like the obvious choice. Don't read it, because [a visitor can overwrite it](https://learn.microsoft.com/en-us/azure/frontdoor/front-door-http-headers-protocol#from-the-front-door-to-the-backend).

`defineProxy` takes `name`, `trust`, `required`, `treatAsStrong`, `edge`, `healthCheck` and `repeats`, [as `proxy` does](../reference/settings.md#options-of-every-proxy). The other options are its own:

- `reads` declares everything your code reads: `headers` that hold an address, `values` with other text, `forwardedFor: n`, or `proxyProtocol: true`. Reading anything else is a compile error.
- `read` returns the visitor's address.
- `reasons` are your own names for `at.stop`.
- `anomalies` are your own codes for `at.anomaly`, each with its class, as in `{ PORT_CHANGED: "SUSPICIOUS" }`.
- `credentials` are the names of the credentials that a [`trust` function](#decide-who-to-trust-with-your-own-code) checks.
- `view` returns extra data for you, which you find in `result.at(name).view` once the proxy is trusted.
- `protocol` returns `"http"` or `"https"`, for a proxy that writes it in a form of its own, such as JSON. It reads headers from `values` with `at.value(name)`. When the header holds nothing else, write its name in [`reads.protocol`](../reference/settings.md#reads) instead, because hopwalk then notices when a proxy nearer to your app overwrites it. Your function would get that proxy's answer without a warning. If that can happen, read the header only while `at.isFirst` is `true`.

Inside `read`, you get the address with one of these, and return what it gives you:

- `at.header(name)` reads a header that holds one address
- `at.forwardedFor(n)` reads the first of the `n` addresses that the proxy added
- `at.report(text)` takes an address that your code found in the text of a header
- `at.proxySource()` reads the address from the PROXY protocol
- `at.stop(reason)` ends without an address
- `at.infrastructure(address)` marks the address as that of a machine, so there is no visitor

The first three take `{ allowPort: true }` when a port follows the address.

`at.report` is for a header with a form of its own, such as JSON or a signed token. Read the header with `at.value`, and hand over what you find in it, or `undefined` when there is nothing. The [Lambda Web Adapter](../setups/aws-lambda.md#with-the-lambda-web-adapter) is an example. hopwalk checks the text like any other address, but it can't see where you took it from:

- Take a field that your proxy writes itself. In a list that a visitor can begin, the first entry is theirs.
- Name the header in `headers`, although it holds more than an address. If the proxy is optional and the header comes without it, the result then has the anomaly [`HEADER_WITHOUT_ITS_PROXY`](../reference/codes.md#header_without_its_proxy).
- For `X-Forwarded-For`, use `at.forwardedFor(n)`. hopwalk refuses that header in `headers` and in `values`, because a visitor can write its first entries.
- In a proxy with [`repeats`](../reference/settings.md#repeats), `at.report` counts as an error of your code, because that proxy reads one more address for each time it repeats.

To look at more than the address, use `at.value(name)`, which is the text of a header or `undefined`. `at.parsed(name)` and `at.parsedForwardedFor(n)` give you addresses as text, so that you can compare them. When something looks wrong, `at.anomaly(code)` adds one of your `anomalies` to the result. `at.notFullyTrusted(code)` adds one of class `INTEGRITY`, and there is no visitor then.

## Decide who to trust with your own code

When a list can't say what you need, `trust` can be a function. Here a gateway is trusted by its address or by its secret:

```ts
import { defineProxy, Hopwalk, type HopwalkInput, ipRanges } from "hopwalk";

declare function hasSecret(input: HopwalkInput): boolean; // as in the first example

const gatewayRanges = ipRanges(["10.20.0.0/16"], { exclusive: "only the gateway's subnet" });

const gateway = defineProxy({
  name: "gateway",
  credentials: ["secret"],
  trust: (at) => at.inRanges(gatewayRanges) ?? at.credential("secret", hasSecret),
  reads: { headers: ["x-gateway-client"] },
  read: (at) => at.header("x-gateway-client"),
});
const hopwalk = new Hopwalk({ proxies: [gateway] });
```

Return one of these checks, or `undefined` to refuse:

- `at.inRanges(set)` passes when the address is in an `ipRanges` set, and is `STRONG` only for a set with `exclusive`
- `at.credential(name, check)` passes when `check` returns `true`, and is `STRONG`
- `at.exclusiveConnection()` passes on a Unix socket or a platform, and works only while `at.isFirst` is `true`
- `at.all(a, b)` passes when all of them pass
- `at.treatAsStrong(reason, a)` makes a passed check `STRONG`
- `at.reject(reason)` refuses with one of your `reasons`

You can also look at `at.address`, `at.connection`, and `at.isFirst`, which says whether the connection itself has to come from this proxy, because the request used none of those before it. For example, `at.connection.kind === ConnectionKind.UNIX_SOCKET ? at.exclusiveConnection() : undefined` trusts a Unix socket and no platform. You can't read headers here, except in a credential: until the proxy is trusted, a visitor may have written them.

## What your functions have to do

hopwalk doesn't wait for promises, so return the answer itself. A promise counts as a failed check, and so does anything but `true` from a credential.

Your functions run on every request that you resolve, at most once each, so keep them fast. Only the `read` of a proxy with [`repeats`](../reference/settings.md#repeats) runs once for each proxy that the request came through. If one throws, your app keeps running: the check counts as failed, and the result has the anomaly `TRUST_CHECK_ERROR`. You get the error through [`onWarning`](../reference/settings.md), as the warning `UNEXPECTED_ERROR`.

Then [test the proxy](testing.md), above all with a request that should be refused.
