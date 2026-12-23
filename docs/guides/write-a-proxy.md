# Write a proxy

If your proxy isn't in [Choose your setup](../setups/README.md), `proxy` is usually enough: you tell it which addresses to trust and which header to read. This page is for proxies that need your own code.

## Check a secret

Some proxies can send a secret with every request. Check it with `secretHeader`:

```ts
import { Hopwalk, proxy, secretHeader } from "hopwalk";

const gateway = proxy({
  name: "gateway",
  trust: secretHeader("x-gateway-secret", process.env.GATEWAY_SECRET),
  reads: { header: "x-gateway-client" },
});
const hopwalk = new Hopwalk({ proxies: [gateway] });
```

The address is `STRONG`, because nobody without the secret can send one. The gateway must write `X-Gateway-Client` itself on every request, or a visitor could send that header through it.

`openssl rand -hex 32` makes a good secret. If your proxy allows fewer characters, use as many as it takes. hopwalk warns about a secret with fewer than 12, because others can guess it. A guess that is almost right takes hopwalk as long as any other, so nobody can find the secret piece by piece. While you change the secret, [your app can accept the new one and the old one](../reference/settings.md#secretheader).

If the secret is missing where your app runs, nobody gets an address, and hopwalk warns at the first request that needs it. It doesn't stop your app, because some frameworks load your settings while they build, when the secret often isn't there. If your app runs on a server such as Fastify, you may want it to stop at once. Then put this line before the settings:

```ts
if (!process.env.GATEWAY_SECRET) throw new Error("GATEWAY_SECRET is missing");
```

In Next.js and SvelteKit this line can also stop a build without the secret. And in Next.js, Nuxt and Astro the app starts all the same, and answers with an error wherever it needs the settings.

You can check the proxy's addresses as well, with `trust: [ipRanges(["10.20.0.0/16"]), secretHeader(...)]`. Both then have to pass.

For every other check there is `credential`. It takes a name and a function of yours, which returns `true` when the request comes from your proxy. This gateway doesn't send its secret, but signs the address with it:

```ts
import { createHmac, timingSafeEqual } from "node:crypto";
import { credential, Hopwalk, type HopwalkInput, proxy } from "hopwalk";

const key = process.env.GATEWAY_KEY;
if (!key) throw new Error("GATEWAY_KEY is missing");

const isSigned = ({ headers }: HopwalkInput) => {
  const address = headers.get("x-gateway-client") ?? "";
  const expected = createHmac("sha256", key).update(address).digest();
  const sent = Buffer.from(headers.get("x-gateway-signature") ?? "", "hex");
  return sent.length === expected.length && timingSafeEqual(sent, expected);
};

const gateway = proxy({
  name: "gateway",
  trust: credential("gateway-signature", isSigned),
  reads: { header: "x-gateway-client" },
});
const hopwalk = new Hopwalk({ proxies: [gateway] });
```

[`timingSafeEqual`](https://nodejs.org/api/crypto.html#cryptotimingsafeequala-b) compares without revealing how much of a guess was right. It throws when the two have different lengths, so the example compares those first. Always check that your key is there, because anyone can sign with an empty one.

Whatever you check must be something that only your own proxy can send, like a secret that only the two of you know, or [a client certificate](#check-a-client-certificate) that only your proxy has. Your customer or profile ID at a CDN is no secret, and neither is a certificate that all customers of a CDN share.

## Check a client certificate

A proxy can also prove itself with a certificate that it shows when it connects to your app. This is often called mutual TLS, or mTLS. Your server has to ask for the certificate, and the check then looks at whose it is:

```ts
import { readFileSync } from "node:fs";
import type { TLSSocket } from "node:tls";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import Fastify, { type FastifyRequest } from "fastify";
import { credential, Hopwalk, type HopwalkInput, proxy, requestType } from "hopwalk";

const isGateway = ({ request }: HopwalkInput<FastifyRequest>) => {
  const socket = request.raw.socket as TLSSocket;
  return socket.authorized && socket.getPeerCertificate().subject.CN === "gateway";
};

const hopwalk = new Hopwalk({
  requestType: requestType<FastifyRequest>(),
  proxies: [
    proxy({
      name: "gateway",
      trust: credential("client-certificate", isGateway),
      reads: { forwardedFor: 1 },
    }),
  ],
});
const hopwalkFastify = fastifyAdapter(hopwalk);

const app = Fastify({
  https: {
    key: readFileSync("app.key"),
    cert: readFileSync("app.crt"),
    ca: readFileSync("our-ca.crt"), // the authority that signs your own certificates
    requestCert: true,
  },
});
await app.register(hopwalkFastify);
```

In Express, the socket is `request.socket`, and [`https.createServer`](https://nodejs.org/api/https.html#httpscreateserveroptions-requestlistener) takes the four options. In nginx, [`proxy_ssl_certificate`](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_ssl_certificate) and `proxy_ssl_certificate_key` name the certificate that it shows your app, and `proxy_pass` has to begin with `https://`.

With `requestCert`, your server [refuses every connection](https://nodejs.org/api/tls.html#tlscreateserveroptions-secureconnectionlistener) without a certificate from the authority in `ca`. That includes the health check of your platform, so give it a port of its own if it has no certificate. For an address, this alone isn't enough. If your billing service has a certificate from the same authority, it gets in as well, and could send your app any address it likes. So the check asks for the name too. It still needs `authorized`, because with `rejectUnauthorized: false` your server also lets in certificates that people made themselves, and anyone can write `gateway` into one.

Some certificates have no common name, which is what `CN` stands for. Compare `getPeerCertificate().subjectaltname` with `"DNS:gateway"` then. If the certificate has several names, write all of them, as in `"DNS:gateway, DNS:gateway.internal"`.

Node knows the certificate only while the connection is open. If you need the address later, for a line in your log when the request is over, call `resolve` once in an `onRequest` hook. hopwalk keeps the result for the request.

## Read the address with your own code

With `defineProxy`, you write the reading yourself. Say all teams in your company share one gateway, and each team has its own rules there. The gateway adds the visitor's address to the end of `X-Forwarded-For`, and writes in `X-Gateway-Team` whose rules let the request through. All of it comes from the same addresses, so you check the team as well:

```ts
import { Assurance, defineProxy, Hopwalk } from "hopwalk";

const gateway = defineProxy({
  name: "gateway",
  trust: ["10.20.0.0/16"], // the gateway's network
  reads: { forwardedFor: 1, values: ["x-gateway-team"] },
  reasons: ["OTHER_TEAM"],
  edge: true,
  read: (at) =>
    at.value("x-gateway-team") === "checkout" ? at.forwardedFor(1) : at.stop("OTHER_TEAM"),
});

const hopwalk = new Hopwalk({ proxies: [gateway], minimumAssurance: Assurance.WEAK });
```

A request through another team's rules gives no address, and `result.stoppedAt.reason` is `OTHER_TEAM`. The address is `WEAK`, because other machines in that network may be able to connect to your app too, and the name of your team is no secret.

Read only what your proxy writes itself on every request. A gateway may also pass on a header such as `X-Client-IP`, which looks like the obvious choice. But if it doesn't overwrite that header, the visitor can write any address there.

To use your proxy in several apps, make it a function that takes what differs between them, such as `trust` and the team. [`azureFrontDoor`](../../packages/proxy-azure-front-door/src/index.ts) is such a function: it checks the ID of a profile at Azure in the same way.

`defineProxy` takes `name`, `trust`, `required`, `treatAsStrong`, `edge`, `healthCheck` and `repeats`, [as `proxy` does](../reference/settings.md#options-of-every-proxy). The other options are its own:

- `reads` declares everything your code reads: `headers` that hold an address, `values` with other text, `forwardedFor: n`, `forwarded: n`, or `proxyProtocol: true`. Reading anything else is a compile error.
- `read` returns the visitor's address.
- `reasons` are your own names for `at.stop`.
- `anomalies` are your own codes for `at.anomaly`, each with its class, as in `{ PORT_CHANGED: "SUSPICIOUS" }`.
- `credentials` are the names of the credentials that a [`trust` function](#decide-who-to-trust-with-your-own-code) checks.
- `view` returns extra data for you, which you find in `result.at(name).view` once the proxy is trusted.
- `protocol` returns `"http"` or `"https"`, for a proxy that writes it in a form of its own, such as JSON. It reads headers from `values` with `at.value(name)`. When the header holds nothing else, write its name in [`reads.protocol`](../reference/settings.md#reads) instead, because hopwalk then notices when a proxy nearer to your app overwrites it. Your function would get that proxy's answer without a warning. If that can happen, read the header only while `at.isFirst` is `true`.

Inside `read`, you get the address with one of these, and return what it gives you:

- `at.header(name)` reads a header that holds one address
- `at.forwardedFor(n)` reads the first of the `n` addresses that the proxy added
- `at.forwarded(n)` does the same with the standard [`Forwarded`](../reference/settings.md#the-standard-forwarded-header) header
- `at.report(text)` takes an address that your code found in the text of a header
- `at.proxySource()` reads the address from the PROXY protocol
- `at.stop(reason)` ends without an address
- `at.infrastructure(address)` marks the address as that of a machine, so there is no visitor

`at.header`, `at.forwardedFor` and `at.report` take `{ allowPort: true }` when a port follows the address.

`at.report` is for a header with a form of its own, such as JSON or a signed token. Read the header with `at.value`, and hand over what you find in it, or `undefined` when there is nothing. The [Lambda Web Adapter](../setups/aws-lambda.md#with-the-lambda-web-adapter) is an example. hopwalk checks the text like any other address, but it can't see where you took it from:

- Take a field that your proxy writes itself. In a list that a visitor can begin, the first entry is theirs.
- Name the header in `headers`, although it holds more than an address. If the proxy is optional and the header comes without it, the result then has the anomaly [`HEADER_WITHOUT_ITS_PROXY`](../reference/codes.md#header_without_its_proxy).
- For `X-Forwarded-For`, use `at.forwardedFor(n)`. hopwalk refuses that header in `headers` and in `values`, because a visitor can write its first entries. They can write those of `Forwarded` too, so use `at.forwarded(n)` for it, and don't split it yourself.
- In a proxy with [`repeats`](../reference/settings.md#repeats), `at.report` counts as an error of your code, because that proxy reads one more address for each time it repeats.

To look at more than the address, use `at.value(name)`, which is the text of a header or `undefined`. `at.parsed(name)` and `at.parsedForwardedFor(n)` give you addresses as text, so that you can compare them. When something looks wrong, `at.anomaly(code)` adds one of your `anomalies` to the result. `at.notFullyTrusted(code)` adds one of class `INTEGRITY`, and there is no visitor then.

## Decide who to trust with your own code

When a list can't say what you need, `trust` can be a function. Here a gateway is trusted by its address or by its signature:

```ts
import { defineProxy, Hopwalk, type HopwalkInput, ipRanges } from "hopwalk";

declare function isSigned(input: HopwalkInput): boolean; // as in "Check a secret"

const gatewayRanges = ipRanges(["10.20.0.0/16"], { exclusive: "only the gateway's subnet" });

const gateway = defineProxy({
  name: "gateway",
  credentials: ["signature"],
  trust: (at) => at.inRanges(gatewayRanges) ?? at.credential("signature", isSigned),
  reads: { headers: ["x-gateway-client"] },
  read: (at) => at.header("x-gateway-client"),
});
const hopwalk = new Hopwalk({ proxies: [gateway] });
```

Return one of these checks, or `undefined` to refuse:

- `at.inRanges(set)` passes when the address is in an `ipRanges` set, and is `STRONG` only for a set with `exclusive`
- `at.credential(name, check)` passes when `check` returns `true`, and is `STRONG`. It takes a function of yours, not a `secretHeader`. Compare a secret there with `timingSafeEqual`, as in [the example with a signature](#check-a-secret), and return `false` when your own secret is missing
- `at.exclusiveConnection()` passes on a Unix socket or a platform, and works only while `at.isFirst` is `true`
- `at.all(a, b)` passes when all of them pass
- `at.treatAsStrong(reason, a)` makes a passed check `STRONG`
- `at.reject(reason)` refuses with one of your `reasons`

You can also look at `at.address`, `at.connection`, and `at.isFirst`, which says whether the connection itself has to come from this proxy, because the request used none of those before it. For example, `at.connection.kind === ConnectionKind.UNIX_SOCKET ? at.exclusiveConnection() : undefined` trusts a Unix socket and no platform. You can't read headers here, except in a credential: until the proxy is trusted, a visitor may have written them.

## What your functions have to do

hopwalk doesn't wait for promises, so return the answer itself. A promise counts as an error, and anything but `true` from a credential as a no.

Your functions can run on every request that you resolve, at most once each, so keep them fast. A `credential` in a list with ranges runs only when the address is in them. Only the `read` of a proxy with [`repeats`](../reference/settings.md#repeats) runs once for each proxy that the request came through. If one throws, your app keeps running, and the result has the anomaly `TRUST_CHECK_ERROR`. The check counts as failed, [also at a proxy with `required: false`](../reference/settings.md#options-of-every-proxy). You get the error through [`onWarning`](../reference/settings.md), as the warning `UNEXPECTED_ERROR`.

Then [test the proxy](testing.md), above all with a request that should be refused.
