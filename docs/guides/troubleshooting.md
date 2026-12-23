# Troubleshooting

Most questions are answered by printing two things, your settings and what happened to a request:

```ts
import { Assurance, ConnectionKind, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});
const result = hopwalk.resolve({
  connection: { kind: ConnectionKind.TCP, address: "198.51.100.4" },
  headers: new Headers({ "x-forwarded-for": "192.0.2.1" }),
});

console.log(hopwalk.describeSettings());
console.log(result.explain());
```

`describeSettings()` puts your settings into words. Below the proxies it says how strong an address can get, here `WEAK`, whether you will know [`http` from `https`](http-or-https.md), and how strong an address has to be for `visitor`:

```text
proxies, nearest the app first:
  1. load-balancer
       trusted by: ranges 10.10.0.0/16, shared: WEAK
       reads: X-Forwarded-For, 1 entry
       required
a fully trusted client can come via: load-balancer (WEAK)
protocol is undefined for a client via: load-balancer, because reads.protocol is left out
visitor may have a WEAK address
```

`explain()` follows one request from proxy to proxy:

```text
connection: TCP 198.51.100.4
proxy load-balancer: NOT_TRUSTED
client: 198.51.100.4 via connection, STRONG
fully trusted: no
stopped at: load-balancer, NOT_TRUSTED
see https://github.com/Gamote/hopwalk/blob/main/docs/guides/troubleshooting.md#not_trusted
anomaly: REQUIRED_PROXY_NOT_TRUSTED, INTEGRITY (proxy load-balancer)
```

The `client` line names the last address that hopwalk reached, even when that isn't the visitor. Only `visitor` and `clientWith` give you a checked address.

When an address header arrived that your settings don't read, one more line at the end names it:

```text
headers that no setting reads: x-real-ip; a visitor can send such headers too
```

If you get the right address, ignore this line, because many proxies send more than one such header. If you don't, this may be the header that your proxy uses. Before you add it to [`reads`](../reference/settings.md#reads), make sure that the proxy overwrites what a visitor writes there.

The output never contains the text of a header, so it is safe to log. It does contain addresses.

## I get no address

The line `stopped at` in `explain()` names the proxy and the reason, and the link after it leads to the reason below. A reason that comes from [your own proxy](write-a-proxy.md) has no link, and neither has `OTHER_PROFILE`, which [Azure Front Door](../setups/azure-front-door.md) explains.

If there is no such line, look at `fully trusted`. When it says `yes`, the address is `WEAK` and you asked for `STRONG`, as `visitor` does until you set [`minimumAssurance`](../reference/settings.md#minimumassurance). [What `trust` takes](../reference/settings.md#what-trust-takes) shows how to get a `STRONG` one. If it is your proxy's address and not the visitor's, [a proxy is missing](#i-get-the-proxys-address-or-the-same-one-for-everybody). When it says `no`, the `anomaly` line tells you why. `FOREIGN_WORKER`, for example, means that a Cloudflare Worker sent the request. If it is yours, add its zone to [`workerZones`](../reference/settings.md#cloudflare).

### `NOT_TRUSTED`

The address that hopwalk had reached didn't match the proxy's `trust`. You find that address one line earlier, as the `connection` or as what the previous proxy `reported`. Whose is it?

If it is your own or a stranger's, the request went around the proxy. On your own machine, [leave the proxies out](../getting-started.md#4-write-your-own-settings). In production, block that path, for example in your firewall.

If it belongs to the proxy, its range is missing from `trust`, and [this section](../setups/README.md#find-the-addresses-of-your-proxy) shows how to find it. When `trust` also checks a secret, the secret is missing or wrong.

If it belongs to another proxy, that one is missing from your list, or the order is wrong. The proxy nearest to your app comes first.

It can also be a [health check](README.md#health-checks) of your platform, such as a Kubernetes probe.

If the result has the anomaly `TRUST_CHECK_ERROR` as well, a check that you wrote yourself failed, and the address may be right. The warning [`UNEXPECTED_ERROR`](#i-see-a-warning) says which check it was.

### `REPORT_MISSING`

The request came from the proxy, but the address in `reads` wasn't there. The `read` lines at the end of `explain()` tell you why:

- `missing` means that the proxy didn't send the header, and [Choose your setup](../setups/README.md) shows how to make it (if it sends another one instead, the last line may name it)
- `missing, because its entry has a hidden name in place of an address` means that the proxy writes [`Forwarded`](../reference/settings.md#the-standard-forwarded-header) without the address, so tell it to write the address
- `1 of 2 addresses` means that `X-Forwarded-For` is shorter than your settings say, as when you wrote `forwardedFor: 2` and the proxy adds only one (correct this soon, because [a visitor can fill the gap](../reference/settings.md#reads); hopwalk also warns you once, with `FORWARDED_FOR_TOO_HIGH`)
- the same from a proxy with `repeats: true` means that every address was in its own `trust`, so one of your own machines made the request, or [a node or gateway took the visitor's place](../reference/settings.md#repeats)

### `REPORT_INVALID`

The proxy sent something that isn't one address. The last lines of `explain()` show how long the text was. Usually it is one of these:

- a port after the address, as in `203.0.113.7:4711`, which needs `allowPort: true`
- a header such as `X-Real-IP` that arrived twice, because the proxy passes on the visitor's own instead of overwriting it (you also see `DUPLICATE_HEADER`)
- a private address such as `10.0.0.5` from a proxy with `edge: true` (if it belongs to a machine of yours and not to the visitor, find out [what put it there](#i-get-the-proxys-address-or-the-same-one-for-everybody), and write `edge: { allowPrivate: true }` only if your visitors have private addresses themselves)
- a word such as `unknown`, when the proxy doesn't know the address either

### `STARTED_AT_PROXY`

This is the proxy's own health check. There is no visitor, and nothing to fix.

### `NO_CONNECTION`

There was no address to start from. If the visitor had already disconnected, [register the adapter](../frameworks/README.md) before your routes. In [Next.js](../frameworks/nextjs.md) there never is one, so the secret of your proxy was missing or wrong. When your app calls its own API, as [Nuxt](../frameworks/nuxt.md) does while it renders a page, nobody connects either, and only [a secret](write-a-proxy.md#check-a-secret) can prove the proxy. If the request came through a Unix socket, or a load balancer called your Lambda function, [add the proxy with `exclusiveConnection`](../setups/README.md).

### `AMBIGUOUS_PROXY`

Two members of a `oneOf` are trusted at the same time. Make sure that their addresses don't overlap, or [tell them apart by a secret](../reference/settings.md#oneof).

### `INTERNAL_ERROR`

hopwalk couldn't read the request. Give the request to your adapter, as in `hopwalkFastify.resolve(request)`. Only `hopwalk.resolve` takes an input instead, such as `nodeInput(request.raw)` in Fastify. If you build the input yourself, check its `address`: it has to be an IP address without a port, or `undefined` when there is none. An empty text means the same as `undefined`.

## I get the proxy's address, or the same one for everybody

Check first that you use `visitor` or `clientWith`. After a failed check, `result.client` holds whoever connected, and that can be a proxy.

Otherwise a proxy is probably missing from the settings, and the warning `PROXY_NOT_IN_SETTINGS` often names its address. If you don't see one, look up whose address you get. Then add that proxy. If it is one more in the same network, [`repeats: true`](../reference/settings.md#repeats) may fit, and that section says when it is safe. If it is a server of yours that calls your API, see [what to do with it](call-another-service.md#a-frontend-server-that-calls-your-api). It can also belong to something that replaced the visitor's address before your proxy saw it, as [a node in Kubernetes](../setups/kubernetes.md#keep-the-visitors-address-on-the-way-in), [a Network Load Balancer](../setups/aws-load-balancer.md#network-load-balancer) or [Docker's gateway](../setups/README.md#do-i-have-to-change-the-settings-when-my-proxys-address-changes) does. If the proxy is there but marked as `required: false`, its range is missing from `trust` or its secret is wrong, and hopwalk takes it for a visitor. [`HEADER_WITHOUT_ITS_PROXY`](#header_without_its_proxy) then often comes with it. And if the proxy adds two addresses to `X-Forwarded-For` instead of one, it needs `forwardedFor: 2`.

### `HEADER_WITHOUT_ITS_PROXY`

A header arrived that only an optional proxy of yours writes, such as `CF-Connecting-IP`, but the request didn't come from that proxy. To find out why, look up the address in the `client` line of `explain()` in the list that your CDN publishes.

If it is there, your own list is out of date, so [replace all of it](keep-a-list-up-to-date.md). If it isn't, someone wrote the CDN's header themselves. Their address is right, and there is nothing to change. Never add an address to `trust` that isn't in the CDN's list.

When `trust` checks a secret instead of addresses, the secret was missing or wrong.

## I get a made-up address

Either the proxy passes on what the visitor wrote, as nginx does until you set [`proxy_set_header`](../setups/nginx.md), or `trust` covers more than the proxy, and someone inside those ranges sends your app a header. A [`forwardedFor` that is too high](../reference/settings.md#reads) has the same effect. It also happens when you read `request.ip` instead of hopwalk's result.

## A list refuses the wrong visitor

Look in your log for the `reason` of the `AccessRefusedError`. [Codes](../reference/codes.md#refused-requests) says what each one means. With `NOT_IN_LIST` or `BLOCKED`, `clientIp` is the address that hopwalk compared with your list. If that is your proxy's address, [this section](#i-get-the-proxys-address-or-the-same-one-for-everybody) helps.

Fastify writes to a log only if you turn it on, as in `Fastify({ logger: true })`. Express prints the error to the console. Hono, Koa, NestJS and Next.js log nothing by themselves, and [their pages](../frameworks/README.md) show how to write the reason down.

## I see a warning

hopwalk logs a warning once, or once for each proxy, function or size that it names. Only `MOST_REQUESTS_WITHOUT_ADDRESS` comes again. To handle them yourself, pass `onWarning` in the settings.

- `ASSURANCE_UNREACHABLE` means that you ask for `STRONG`, but your settings can't give it, or not to visitors who come through the proxy that the message names. [Make the address `STRONG`](../reference/settings.md#what-trust-takes), in [a `trust` function of yours](write-a-proxy.md#decide-who-to-trust-with-your-own-code) with a check that is `STRONG`, or ask for `WEAK` where [that is enough](../how-it-works.md#weak-and-strong), which for `visitor` means `minimumAssurance: Assurance.WEAK` in the settings. If you want to refuse those visitors, change nothing.
- `ADAPTER_REGISTERED_LATE` goes away when you register the adapter before your routes, on the app that serves them. In Fastify it also comes when your code asks [before any hook runs](../frameworks/fastify.md), and then you can ignore it. For a WebSocket in Express it doesn't help to register earlier, because Express never sees the request that opens one. If you ask as soon as the WebSocket opens, the answer is right and you can ignore the warning, also when it comes from [a list of addresses](allow-or-block-addresses.md#what-a-list-covers).
- `INPUT_UNREADABLE` means that your code gave `resolve` something that isn't a request, often `undefined`. The message starts with the name of the adapter, or with `hopwalk: resolve()` if you call `hopwalk.resolve` yourself.
  - An adapter takes what your framework passes to a route: `request` in Fastify, `req` in Express, `c` in Hono and `ctx` in Koa. A part of it, such as `request.raw` or `ctx.req`, isn't enough. If you do that already, look at the option `input` of the adapter, because it can't read these requests.
  - `hopwalk.resolve` takes [`connection` and `headers`](../frameworks/another-framework.md), and never a request. Write the kind with `ConnectionKind`, as in `ConnectionKind.TCP`, and give the address as text. In Bun that is `server.requestIP(request)?.address`, with `.address` at the end. `nodeInput` makes both from Node's own request.
  - If your own code opens WebSockets beside Koa or Fastify, it has only Node's request. Give that to `hopwalk.resolve(nodeInput(request))`, with `nodeInput` from `@hopwalk/adapter-node`.
- `FRAMEWORK_TRUSTS_EVERY_PROXY` is about `trustProxy` in Fastify, `trust proxy` in Express and `proxy` in Koa. With this setting, visitors choose what `request.ip`, `req.ip` and `ctx.ip` say, so turn it off or don't use them. For Fastify and Express, [Switch to hopwalk](switch-to-hopwalk.md) shows how to do that step by step.
- `FRAMEWORK_COUNTS_PROXIES` is about a number in the setting of Fastify or Express, or `maxIpsCount` in Koa. Express and Koa then take that many addresses on trust and never check who connects, so a visitor who finds a shorter way to your app chooses what `req.ip` or `ctx.ip` says. An older Fastify does the same. A newer one trusts nobody when it is given a number, and `request.ip` is your proxy's address. Turn the setting off or don't use them. [Switch to hopwalk](switch-to-hopwalk.md) shows how for Fastify and Express.
- `PROXY_NOT_IN_SETTINGS` names a private address that came with an address from outside before it in `X-Forwarded-For` or `Forwarded`. If a proxy of yours has it, do what the message says: add that proxy to `proxies`, let the one it names [repeat](../reference/settings.md#repeats), or correct the `trust` of the entry that it already has. If a server of yours has it, [see what your API needs](call-another-service.md#a-frontend-server-that-calls-your-api). If neither does, something replaced the visitor's address, and [this section](#i-get-the-proxys-address-or-the-same-one-for-everybody) names what it can be.
- `FORWARDED_FOR_TOO_HIGH` names a proxy that adds fewer addresses to `X-Forwarded-For` than you wrote in `forwardedFor`. [`reads`](../reference/settings.md#reads) shows how to find the right number. If it is right for most requests, some of them take a shorter way to your app, and on that way anyone can make up an address.
- `PROTOCOL_MISSING` names a proxy that should say whether a visitor used `http` or `https`, and why hopwalk doesn't know. `request.protocol` stays what your framework says then. If the header didn't come, [let the proxy write it](http-or-https.md#pass-on-https). If a proxy nearer to your app writes the same one, let that proxy pass on what arrives, and take `protocol` out of its entry. An AWS load balancer always writes its own, so behind two of them in a row the visitor's protocol is lost.
- `HOSTS_MISSING` means that your app asks for `host`, and hopwalk doesn't know which names it has. [List them](host-name.md).
- `SECRET_MISSING` names a header whose secret your app doesn't have. Give it to the app where it runs, usually as an environment variable, and restart the app.
- `SECRET_TOO_SHORT` names a header whose secret others can guess. [Make a longer one](write-a-proxy.md#check-a-secret).
- `RATE_LIMIT_SIZE_INVALID` names a size that you gave [`rateLimitKey`](../reference/result.md#ratelimitkey) and the one that hopwalk uses in its place. Your limit still works, but maybe not by the network that you meant. If the size comes from a setting outside your code, look there first, and turn a text into a number with `Number`.
- `MOST_REQUESTS_WITHOUT_ADDRESS` names the proxy and [the reason](#i-get-no-address) why most requests end there. Often the proxy got new addresses. If the message names private ones and [they belong to that proxy](../setups/README.md#find-the-addresses-of-your-proxy), add their network to its `trust`. If they belong to another proxy of yours, add that one to `proxies` instead. Don't add them if they are [Docker's gateway](../setups/README.md#do-i-have-to-change-the-settings-when-my-proxys-address-changes) or something else that replaced the visitor's address. When it names none, look at the reason. With `NOT_TRUSTED`, most requests go around that proxy, or something that `trust` checks has changed, such as an address or a secret. hopwalk repeats this at most every 10 minutes, until it is no longer true.
- `UNEXPECTED_ERROR` means that a function you gave hopwalk failed, such as the `read` of your own proxy. The message names the function, and `error` in `onWarning` says why. If it is the input function of the hono adapter, your code probably calls `app.fetch` [without its second argument](../frameworks/hono.md#when-your-code-calls-appfetch), or gives `resolve` something other than `c`. The console doesn't show the error, because its text can contain parts of a request.

## hopwalk throws when my app starts

A `HopwalkConfigError` means that the settings contradict themselves, or can't give what a part of your app asks for. Its message says what is wrong, and [Codes](../reference/codes.md#configuration-errors) lists every case. While hopwalk handles a request, it never throws.
