# Result

`resolve` returns a result for each request. Here is one for a visitor who comes through a load balancer and sends a made-up address along:

```ts
import { Assurance, ConnectionKind, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

const result = hopwalk.resolve({
  connection: { kind: ConnectionKind.TCP, address: "10.10.3.21" },
  headers: new Headers({ "x-forwarded-for": "192.0.2.1, 203.0.113.7" }),
});

console.log(result.visitor?.ip); // 203.0.113.7
```

Most apps need only `visitor`. The rest helps you to log a request, or to find out what went wrong with it:

| Part                                                | What it gives you                                           |
| --------------------------------------------------- | ----------------------------------------------------------- |
| [`visitor`](#visitor)                               | The visitor, if every check passed                          |
| [`clientWith(options)`](#clientwith)                | The same, for a strength that you choose on the spot        |
| [`protocol`](#protocol)                             | Whether they used `http` or `https`                         |
| [`host`](#host)                                     | Which of your app's names they asked for                    |
| [`headersForNextService()`](#headersfornextservice) | What another service of yours should know about the visitor |
| [`rateLimitKey()`](#ratelimitkey)                   | The key to count this request by in a rate limit            |
| [`client`](#client)                                 | The last address hopwalk reached, even after a failed check |
| [`fullyTrusted`](#fullytrusted)                     | Whether every check passed                                  |
| [`stoppedAt`](#stoppedat)                           | Where and why hopwalk stopped early                         |
| [`anomalies`](#anomalies)                           | What was wrong or unusual about the request                 |
| [`proxies`](#proxies)                               | What happened at each proxy                                 |
| [`at(name)`](#atname)                               | What happened at one proxy, with its extra data             |
| [`connection`](#connection)                         | How the request reached your app                            |
| [`logFields()`](#logfields)                         | The result as plain values for a logger                     |
| [`explain()`](#explain)                             | The result as text for people                               |

To write down the type of a result, see [The type of a result](#the-type-of-a-result).

## `visitor`

Holds whoever made the request, or `undefined` when a check failed or the address isn't as strong as [`minimumAssurance`](settings.md#minimumassurance) in your settings asks for. Use it for decisions, such as a rate limit.

It has the same fields as [`client`](#client), and is never a health check. The two differ after a failed check: `visitor` is who hopwalk vouches for, and `client` is the last address it reached. A copy of the result, as in `{ ...result }`, has no `visitor`, so read it from the result itself.

## `clientWith`

Returns the visitor as well, for a place that needs another strength than your settings ask for, such as an allow-list on AWS Lambda. With an adapter, [`allowOnly`](../guides/allow-or-block-addresses.md#let-only-some-addresses-in) does that for you.

| Option                | Type        | Default         | What it does                            |
| --------------------- | ----------- | --------------- | --------------------------------------- |
| `minimumAssurance`    | `Assurance` | you must set it | Says how strong the address must be     |
| `requireFullyTrusted` | boolean     | `true`          | With `false`, accepts failed checks too |

[`minimumAssurance`](settings.md#minimumassurance) takes the same two values here as in the settings.

Leave `requireFullyTrusted` alone if you can, because after a failed check the address may be a proxy's own.

## `protocol`

Is `"http"` or `"https"`, depending on what the [`client`](#client) used, or `undefined` when nobody says it. The outermost proxy that the request came through decides, with the header that its settings name as [`protocol`](settings.md#reads). For a request without a proxy it is the connection to your own app, and on AWS Lambda `"https"`, because [function URLs](https://docs.aws.amazon.com/lambda/latest/dg/urls-configuration.html) and [API Gateway](https://aws.amazon.com/api-gateway/faqs/) take nothing else.

When the header is missing or was overwritten, hopwalk also warns with [`PROTOCOL_MISSING`](codes.md#warnings). When the settings name no header, it stays silent, and [`describeSettings()`](settings.md#describesettings) tells you.

In a framework, `request.protocol` gives the same answer, and [falls back to the framework's own](../guides/http-or-https.md). Like `visitor`, `protocol` is missing in a copy of the result.

## `host`

Is the name that the request asked for, such as `shop.example`, if it is one of those in [`hosts`](settings.md#hosts). For any other name it is `undefined`, and also when your settings have no `hosts`. hopwalk then warns with [`HOSTS_MISSING`](codes.md#warnings). It is in small letters, and has a port only when that isn't 80 or 443, as in `localhost:3000`.

The name comes from the outermost proxy that says it, and otherwise from the `Host` that reached your app. Anyone can ask for any of your names, so `host` proves nothing about who they are. With `"*"` in `hosts` it can be any name at all, and [your app has to check it](../guides/host-name.md#names-that-you-only-learn-while-your-app-runs).

Like `visitor`, `host` is missing in a copy of the result.

## `headersForNextService`

Returns headers for a request to another service of yours: `X-Forwarded-For` with the address of [`visitor`](#visitor), `X-Forwarded-Proto` with [`protocol`](#protocol), and `X-Forwarded-Host` with [`host`](#host). Each is left out when there is none, and so is a host that isn't in your list and only passed because of `"*"`.

To pass a whole request on, call it with the headers of that request, as an object or as a Web `Headers`. You get them back by their lower-case names, without these:

- `Forwarded`, and everything that begins with `X-Forwarded`, such as `X-Forwarded-Port`
- the headers in which other proxies, CDNs and hosts name a visitor, such as `X-Real-IP` and `CF-Connecting-IP`
- the headers that your settings read

They go even when your own proxy wrote them, because the headers above take their place. A header with a secret for [`secretHeader`](settings.md#secretheader) goes as well, because whoever knows the secret can make up addresses in your app. So does `Connection`, because a proxy on the way drops every header that it names, and a visitor could name these. All others stay, and three of them may be ones that you don't want to pass on. One is `Host`, which anyone can write. `fetch` replaces it with the name of the other service, but `http.request` in Node sends it as it is. Another is a secret that a [`credential`](settings.md#credential) of your own checks, since hopwalk can't see which header your code reads. The third is a header with a name of your own, such as `X-Visitor-Ip`, unless your settings read it. Remove them yourself if the other service shouldn't get them.

[A frontend server that calls your API](../guides/call-another-service.md#a-frontend-server-that-calls-your-api) has examples for both.

## `rateLimitKey`

Returns the text by which a [rate limit](../guides/limit-requests.md) counts this request. That is the address in [`client`](#client), also after a failed check, because a proxy you trust saw it. When there is no `client`, or a proxy [objected](../guides/write-a-proxy.md#read-the-address-with-your-own-code) to its address, it is the address of the [`connection`](#connection), and `unknown` when that has none, as on a Unix socket. So the key isn't always a visitor, and you shouldn't show it as one.

IPv6 addresses count by their network of 64 bits. An IPv4 address counts alone, also when it connects inside an IPv6 address, as in `64:ff9b::203.0.113.7`. Other sizes go in as `rateLimitKey({ ipv4: 24, ipv6: 56 })`, or only one of them.

A size is a whole number, from 1 to 32 for `ipv4` and from 1 to 128 for `ipv6`. TypeScript refuses any other number that you write in your code. When a wrong one comes from somewhere else, such as an environment variable, the request still gets its key. hopwalk then counts as if you had left this size out, and warns with [`RATE_LIMIT_SIZE_INVALID`](codes.md#warnings).

## `client`

Holds the last address that hopwalk reached, or `undefined` if there is none. It is meant for logs: after a failed check it is whoever connected, even when its `assurance` is `STRONG`, and that isn't always the visitor.

| Field            | Type                   | What it holds                                           |
| ---------------- | ---------------------- | ------------------------------------------------------- |
| `ip`             | text                   | The address                                             |
| `version`        | `4` or `6`             | Whether it is IPv4 or IPv6                              |
| `via`            | text                   | The proxy that reported it, or `"connection"`           |
| `assurance`      | `"STRONG"` or `"WEAK"` | How strong the address is                               |
| `infrastructure` | boolean                | `true` if it belongs to a machine, as in a health check |

## `fullyTrusted`

Is `true` when the request came the way your settings describe: through every required proxy, each of which reported an address. It is `false` as soon as a check failed, and for a health check.

## `stoppedAt`

Is `undefined` when hopwalk got to the end. Otherwise it is `{ proxy, reason }`, such as `{ proxy: "load-balancer", reason: "NOT_TRUSTED" }`. When the connection itself was the problem, `proxy` is `"connection"`. [Codes](codes.md#stop-reasons) lists the reasons.

A visitor who goes around a proxy with `required: false` is fine. If hopwalk uses no other proxy after it, this field still names it, or the last of them when there are several. To find requests that went wrong, look at `fullyTrusted` instead.

## `anomalies`

A list of what was wrong or unusual, each with three fields:

| Field     | What it holds                                                          |
| --------- | ---------------------------------------------------------------------- |
| `code`    | What happened, such as `"REPORT_MISSING"`                              |
| `class`   | How serious it is: `"INTEGRITY"`, `"SUSPICIOUS"` or `"INFO"`           |
| `concern` | What it is about, as `{ proxy: "nginx" }` or `{ header: "x-real-ip" }` |

[Codes](codes.md#anomalies) explains all of them. In your own code, compare with `AnomalyClass.INTEGRITY` and `AnomalyCode.REPORT_MISSING` instead of the text.

Visitors can cause some anomalies on purpose, so a result keeps at most 16 of the less serious ones. `anomaliesDropped` counts the rest.

## `proxies`

A list with one entry for each proxy that hopwalk reached, the nearest first:

| Field       | What it holds                                              |
| ----------- | ---------------------------------------------------------- |
| `name`      | The proxy's name                                           |
| `status`    | How it went, as described below                            |
| `assurance` | How strongly the proxy was trusted, `"STRONG"` or `"WEAK"` |
| `reported`  | The address that the proxy reported, if it did             |
| `reason`    | Why hopwalk stopped here, if it did                        |

The `status` is one of these, which `ProxyStatus` has as constants:

- `"TRUSTED"`: hopwalk recognized the proxy and read the address
- `"NOT_TRUSTED"`: the request didn't come from this proxy
- `"REPORT_FAILED"`: hopwalk recognized the proxy, but it sent no valid address
- `"STARTED_AT_PROXY"`: the request is the proxy's own health check

## `at(name)`

Returns the entry of one proxy, as in `result.at("load-balancer")`. A misspelt name doesn't compile. If hopwalk stopped before it got there, the `status` is `"NOT_REACHED"`.

It has one more field, `view`, with extra data that some proxies offer. For Cloudflare, that is [what its other headers held](settings.md#what-you-find-in-view). `view` is `undefined` unless the `status` is `"TRUSTED"`, so write `result.at("cloudflare").view?.worker`.

## `connection`

Says how the request reached your app. Its `kind` is one of these, which `ConnectionKind` has as constants:

- `"TCP"` is a normal network connection, and `ip` is the address at the other end
- `"UNIX_SOCKET"` has no address
- `"PROXY_PROTOCOL"` is a network connection on which your server read a PROXY protocol header
- `"PLATFORM"` means that a platform such as AWS Lambda called your code (it also has the platform's `name`)
- `"UNREADABLE"` means that hopwalk couldn't read the request

## `logFields()`

Returns the result as plain values, ready for a logger. `JSON.stringify(result)` writes the same. [Log addresses](../guides/log-addresses.md) shows the output.

If you want to keep something after the request, keep these fields and not the result. A result from `hopwalk.resolve` holds all headers of its request in memory, cookies among them.

## `explain()`

Returns text that follows the request from proxy to proxy. [Troubleshooting](../guides/troubleshooting.md) shows how to read it. It contains addresses and host names, but never the text of a header as it came. Call it while you handle the request, because it looks at the request's headers again.

## The type of a result

When you pass a result to your own function, use one of two types. `ClientAddress` fits the result of any settings. `ResultOf<typeof hopwalk>` is the result of one `hopwalk` in particular, so `at` knows the names of its proxies.

```ts
import { type ClientAddress, Hopwalk, type ResultOf } from "hopwalk";

const hopwalk = new Hopwalk();

export type MyResult = ResultOf<typeof hopwalk>;

export function country({ visitor }: ClientAddress, lookUp: (ip: string) => string) {
  return visitor === undefined ? undefined : lookUp(visitor.ip);
}
```

To pass `hopwalk` itself to a function, see [Share the address in your app](../guides/share-the-address.md#pass-hopwalk-to-a-function).
