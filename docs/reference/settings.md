# Settings

The settings tell hopwalk which proxies stand in front of your app, how to recognize each one, and where each one writes the visitor's address. This app runs behind an nginx, and Cloudflare is in front of that:

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";

export const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "nginx",
      trust: ["10.10.0.0/16"], // how to recognize it
      reads: { forwardedFor: 1 }, // where it writes the address
    }),
    cloudflare({ trust: cloudflareRanges }),
  ],
  minimumAssurance: Assurance.WEAK, // how sure you need to be
});
```

You probably don't have to write yours from scratch, because [Choose your setup](../setups/README.md) has settings to copy. This page explains every option:

- [`new Hopwalk(settings)`](#new-hopwalksettings)
- Describe a proxy
  - [Options of every proxy](#options-of-every-proxy)
  - [`proxy`](#proxy)
  - [`awsAlb`](#awsalb)
  - [`azureFrontDoor`](#azurefrontdoor)
  - [`cloudflare`](#cloudflare)
  - [`oneOf`](#oneof)
- Recognize a proxy
  - [What `trust` takes](#what-trust-takes)
  - [`ipRanges`](#ipranges)
  - [`replaceableRanges`](#replaceableranges)
  - [`specialRanges`](#specialranges)
  - [`secretHeader`](#secretheader)
  - [`credential`](#credential)
  - [`exclusiveConnection`](#exclusiveconnection)
- [What counts as an address](#what-counts-as-an-address)

## `new Hopwalk(settings)`

Create one when your app starts, and use it for every request.

| Option             | Type                             | Default        | What it does                               |
| ------------------ | -------------------------------- | -------------- | ------------------------------------------ |
| `proxies`          | list of proxies                  | none           | Names the proxies in front of your app     |
| `minimumAssurance` | [`Assurance`](#minimumassurance) | `STRONG`       | Says how strong the address must be        |
| `hosts`            | [list of names](#hosts)          | none           | Names your app, for `host` of a result     |
| `onWarning`        | function                         | `console.warn` | Receives hopwalk's warnings                |
| `requestType`      | `requestType<T>()`               | none           | Names the type of your framework's request |

In `proxies`, the proxy nearest to your app comes first. Every request must come through all of them, unless you mark one as `required: false`.

`onWarning` gets each [warning](codes.md#warnings) as `{ code, message }`, nearly all of them only once. With `UNEXPECTED_ERROR` there is also `error`, which is what your function threw.

You need `requestType` only for a [`credential`](#credential) that looks at your framework's request.

If the settings contradict themselves, you get a [`HopwalkConfigError`](codes.md#configuration-errors) from `new Hopwalk`, or already from a function such as `proxy` or `ipRanges`. So you notice when your app starts and not with the first visitor.

### `minimumAssurance`

Says how strong an address has to be before you get it as the [`visitor`](result.md#visitor) of a result. `Assurance.STRONG` accepts only an address that nobody can have made up, and `Assurance.WEAK` accepts both strengths. [How it works](../how-it-works.md#weak-and-strong) explains the difference and when `WEAK` is enough.

If you leave it out, `STRONG` applies. When your settings can't give a `STRONG` address, there is then never a visitor, and the warning [`ASSURANCE_UNREACHABLE`](codes.md#warnings) tells you with the first request that asks. If you write `STRONG` yourself, your app doesn't start in that case. On a platform such as AWS Lambda it starts and warns, because only a request shows that a platform calls your code. A proxy whose `trust` is a [function](../guides/write-a-proxy.md#decide-who-to-trust-with-your-own-code) neither warns nor stops your app, since only that function knows how strong an address gets.

The texts `"WEAK"` and `"STRONG"` work too, but prefer `Assurance`: your editor explains each value, and finds every place where you use it.

### `hosts`

Lists the names under which visitors reach your app. [`host`](result.md#host) of a result is then the one that a request asked for, or `undefined` if it isn't in the list:

```ts
import { Hopwalk } from "hopwalk";

const hopwalk = new Hopwalk({ hosts: ["shop.example", "*.shops.example", "localhost:3000"] });
```

| Entry             | What it takes                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------- |
| `shop.example`    | This name                                                                                                             |
| `*.shops.example` | One more part in front, as in `anna.shops.example`, but not `shops.example` and not `a.b.shops.example`               |
| `localhost:3000`  | A name with a port                                                                                                    |
| `[::1]:3000`      | An IPv6 address, which needs the brackets                                                                             |
| `*`               | Every name, and then [your app has to check it](../guides/host-name.md#names-that-you-only-learn-while-your-app-runs) |

Write a port only if your visitors see one in the address bar. An entry without one stands for the ports 80 and 443, which browsers leave out, so `shop.example:8443` needs an entry of its own. Capital letters and a dot at the end make no difference. A rule in your proxy may be stricter about the spelling, so if one keeps visitors away from a name in this list, such as `admin.shop.example`, let your app check it too. Otherwise `admin.shop.example.` could get past that rule.

Your app doesn't start with an entry that isn't a name, and the error says what to write in its place. That goes for a whole address such as `https://shop.example/`. It also goes for a name with other letters: browsers send `münchen.example` as `xn--mnchen-3ya.example`, so that is what belongs into the list.

If you leave `hosts` out, there is never a `host`, and the first time you ask for it hopwalk warns with [`HOSTS_MISSING`](codes.md#warnings). [The host name](../guides/host-name.md) has examples.

### `resolve(input)`

Returns the [result](result.md) for one request, and never throws. With an adapter you don't call it yourself: you call the adapter's own `resolve(request)`, as [Frameworks](../frameworks/README.md) shows. Without one, [Another framework](../frameworks/another-framework.md) shows how to make the input.

### `describeSettings()`

Returns your settings in words: how hopwalk recognizes each proxy, what it reads, how strong an address can get, how strong it has to be for `visitor`, and which names your app has. Print it when you aren't sure what your settings mean.

## Options of every proxy

`proxy`, `awsAlb`, `azureFrontDoor` and `cloudflare` all take these:

| Option          | Type                           | Default                                                        | What it does                                 |
| --------------- | ------------------------------ | -------------------------------------------------------------- | -------------------------------------------- |
| `trust`         | [see below](#what-trust-takes) | you must set it                                                | Says how to recognize the proxy              |
| `name`          | text                           | `"proxy"`, `"aws-alb"`, `"azure-front-door"` or `"cloudflare"` | Names the proxy in the result                |
| `required`      | boolean or function            | `true`                                                         | Says whether every request comes through it  |
| `treatAsStrong` | text                           | none                                                           | Makes the address `STRONG`, with your reason |

Without `trust`, your app doesn't start. Two proxies can't have the same `name`.

Set `required: false` for a proxy that only some visitors come through. When a request didn't come through it, hopwalk goes on as if the proxy weren't in the list. So the next one is checked, and has to be there if it is required.

Be careful with `trust` then. If a range of the proxy is missing there, or its secret is wrong, and no other proxy follows, hopwalk takes it for a visitor who came directly, and you get the proxy's own address. Straight to your app, or behind a load balancer with `exclusive`, a public address is even `STRONG`. For a private one, hopwalk often [notices the mistake](../how-it-works.md#a-proxy-missing-from-your-settings). When the proxy has a header of its own, such as `CF-Connecting-IP`, the anomaly [`HEADER_WITHOUT_ITS_PROXY`](../guides/troubleshooting.md#header_without_its_proxy) tells you. In a rate limit or a block list, everyone who comes through the same server of that proxy then counts as one visitor.

If a check that you wrote yourself gives no answer, because it throws an error or returns a promise, for example, hopwalk can't tell whether the request came through the proxy. The proxy then counts as required for this request, and there is no visitor. So when its header is missing, return `false` from a `credential`, and `undefined` from a `trust` function. Otherwise visitors who come directly get no address either.

That can't happen to visitors from outside the ranges when `trust` is a list with ranges and a `credential`, such as `[ipRanges(ranges), credential("signature", isSigned)]`. hopwalk doesn't ask your check about their address at all, so you also learn that it is broken only when a request comes from inside the ranges.

With a function you decide for each request, which is safer when you know the hostnames that skip the proxy: it gets the request's `headers` and `connection`, as in `(input) => input.headers.get("host") !== "direct.example.com"`, and only `false` lets a request skip the proxy.

Use `treatAsStrong` when you have proof that hopwalk can't see, such as a client certificate that only this proxy has and that was checked before the request reached your app. The text is your reason, which `describeSettings()` prints so that a colleague can check whether it still holds. On a platform such as AWS Lambda it has no effect here, because hopwalk can't see who calls your code. There, give it to the connection, as in [`awsLambdaInput(event, { treatAsStrong })`](../setups/aws-lambda.md).

## `proxy`

Describes any proxy that has no function of its own here, such as nginx, Traefik or a Kubernetes ingress.

```ts
import { proxy } from "hopwalk";

export const nginx = proxy({
  name: "nginx",
  trust: ["10.10.0.0/16"],
  reads: { header: "x-real-ip" },
});
```

Besides the [options of every proxy](#options-of-every-proxy), it takes these:

| Option        | Type                               | Default         | What it does                             |
| ------------- | ---------------------------------- | --------------- | ---------------------------------------- |
| `reads`       | [an object](#reads)                | you must set it | Says where the proxy writes the address  |
| `allowPort`   | boolean                            | `false`         | Accepts a port after the address         |
| `healthCheck` | `{ userAgent }`                    | none            | Recognizes the proxy's own health checks |
| `edge`        | `true` or `{ allowPrivate: true }` | none            | Marks the outermost proxy                |
| `repeats`     | boolean                            | `false`         | Allows several of them in a row          |

### `reads`

Which one you need depends on what your proxy does:

- `{ forwardedFor: 1 }` is for a proxy that adds one address to the end of `X-Forwarded-For`. If yours adds two, write `2`, and hopwalk reads the first of them.
- `{ forwarded: 1 }` is for a proxy that adds its own entry to the standard [`Forwarded`](#the-standard-forwarded-header) header, as in `for=203.0.113.7;proto=https`.
- `{ header: "x-real-ip" }` is for a proxy that writes the address to a separate header. It must overwrite what the visitor sent in that header.
- `{ proxyProtocol: true }` is for a proxy that sends the [PROXY protocol](../setups/proxy-protocol.md). It works only for the first proxy.

Each of them can have `protocol` as well, as in `{ forwardedFor: 1, protocol: "x-forwarded-proto" }`. It names the header in which the proxy writes whether it was called over `http` or `https`, and [http or https](../guides/http-or-https.md) shows what you gain. The proxy must write that header on every request, whatever the visitor sent. In front of a function URL or an API Gateway on AWS Lambda, let it write one with another name than `X-Forwarded-Proto`. hopwalk doesn't believe that one there, because AWS stands between your proxy and your app. hopwalk reads the header only from the outermost proxy that a request came through, and accepts `ws` and `wss` too, which some proxies write for a WebSocket.

They can have `host` too, as in `{ forwardedFor: 1, host: "x-forwarded-host" }`. It is for a proxy that sends your app another `Host` than the visitor's, and names the header in which that proxy writes the visitor's. Here too, the proxy must write the header on every request. Without [`hosts`](#hosts), nobody reads it. [The host name](../guides/host-name.md#when-your-proxy-changes-host) says which proxies need it.

Never write a higher number in `forwardedFor` or `forwarded` than your proxy adds, because hopwalk would then read an address that the visitor wrote. Say the proxy adds one and you wrote `2`. Most visitors send no `X-Forwarded-For`, and you get no address for them. But for a visitor who sends a made-up one, you get exactly that, and with `exclusive` it is even `STRONG`. The first honest visitor causes the warning [`FORWARDED_FOR_TOO_HIGH`](codes.md#warnings). To find the right number, send your app a request with `X-Forwarded-For: 192.0.2.1` and log the header. The addresses after this one were added by all your proxies together, and those of the proxy nearest to your app come last. Give each proxy only its own. Behind Cloudflare and nginx you see two, one from each, and nginx still gets `forwardedFor: 1`. If `192.0.2.1` is gone, one of the proxies replaced the header, and every address you see comes from them.

When you use `header` and a proxy further out uses `forwardedFor`, or is `azureFrontDoor` or `cloudflare`, hopwalk has to know whether the proxy in between also adds to `X-Forwarded-For`. If it doesn't, write `{ header: "x-real-ip", appendsForwardedFor: false }`. If it does, use `forwardedFor` for it. In the same way, a proxy that you read from another header needs `appendsForwarded: false` when one further out uses `forwarded`, as in `{ forwardedFor: 1, appendsForwarded: false }`. `awsAlb` has that built in.

### The standard `Forwarded` header

Some proxies write everything about a request into one header, which [has a standard](https://www.rfc-editor.org/rfc/rfc7239). HAProxy does it [with one line](../setups/haproxy.md#the-standard-forwarded-header), and [OpenShift's router](../setups/kubernetes.md#openshift) and [Clever Cloud](../setups/clever-cloud.md#http-or-https) do it without being asked. If yours writes `X-Forwarded-For` as well, both give you the same address. What you gain with `forwarded` is the [`protocol`](result.md#protocol), which hopwalk takes from `proto` in the same entry. If the entry has a `host`, [`host`](result.md#host) of a result comes from there too. A header that you name as `protocol` or `host` counts before the entry.

With `forwarded: 1`, hopwalk reads the last entry, and nothing that a visitor wrote before it can change what it finds there. Only a `Host` that your proxy copies into the entry can, and the end of this section says what to look at. A port after the address needs no `allowPort`. Some proxies hide the address and write `for=unknown` or a made-up name such as `for=_a1b2`. You get no address then, and [`explain()`](result.md#explain) says why.

Use it only for a proxy that adds an entry of its own. Many proxies don't know this header and pass on what the visitor wrote, among them Caddy, Traefik, Apache and an nginx that you didn't tell anything else. Behind one of those, `forwarded: 1` lets visitors choose their address. To find out, send your app a request with `Forwarded: for=192.0.2.1`, and log the header. Another entry has to come after this one, or stand in its place.

A proxy may also copy the visitor's `Host` into its entry as it is, and OpenShift's router does. With a `Host` such as `a;for=192.0.2.1`, a visitor could then add an address to that entry. So for a request whose `Host` has a quote, a backslash, a comma or a semicolon, hopwalk gives no address and no name from `Forwarded`. No real name has one of these.

hopwalk sees only the `Host` that arrives at your app, so that has to be the one that stands in the entry. No proxy between the two may change it. If one does, leave `host` out of the entry, or read the address from another header. In nginx, write `$host` in both places, and never `$http_host` into the entry. [`$host`](https://nginx.org/en/docs/http/ngx_http_core_module.html#var_host) is the name in the request line if there is one, so a visitor could send a good name there and `a,for=192.0.2.1` as `Host`. You would then get the made-up address as if your proxy had seen it.

### `allowPort`

Some proxies write the visitor's port as well, as in `203.0.113.7:443` or `[2001:db8::1]:443`. With `allowPort: true`, hopwalk accepts that and drops the port.

### `healthCheck`

Give it the exact `User-Agent` that your proxy's health checks send, as in `{ userAgent: "my-proxy-health" }`. You get no visitor for such a request, and instead of a missing address hopwalk reports the harmless [`STARTED_AT_PROXY`](codes.md#info). It works only for the first proxy.

### `edge`

Set `edge: true` on the outermost proxy, the last one in your list, which visitors connect to from the internet. Visitors from the internet never have a private address, so hopwalk then refuses one from this proxy. If your visitors can have one, as in a company network, write `edge: { allowPrivate: true }`. `azureFrontDoor` and `cloudflare` always count as the edge.

### `repeats`

Set `repeats: true` when requests pass one or more of your proxies in the same network and you can't say how many, as in a [Kubernetes cluster](../setups/kubernetes.md#several-proxies-in-the-cluster):

```ts
import { proxy } from "hopwalk";

export const cluster = proxy({
  name: "cluster",
  trust: ["10.0.0.0/16"], // the network of the pods, without the nodes
  reads: { forwardedFor: 1 },
  repeats: true,
  edge: true,
});
```

As long as the address that the proxy reports is in its own `trust`, hopwalk takes it for one more of these proxies and reads the next one. The first address outside is the visitor's, or belongs to the next proxy in your list. In the result all of them are one proxy, and `explain()` says how many there were.

Use it only if the outermost of them sees the visitor's own address. In a cluster, a node often puts its address there instead, and so does Docker's gateway. When that address is in `trust` as well, hopwalk takes it for one more proxy and reads on, in what the visitor wrote. Honest visitors then get no address, but one who makes up an `X-Forwarded-For` chooses theirs, and `edge: true` doesn't refuse it. The same happens when you list several proxies with the same range instead.

Every machine in these ranges can make up a visitor, so the address is `WEAK`. If nothing but your proxies has an address there, say so with [`treatAsStrong`](#options-of-every-proxy), and the address is `STRONG`. A reason that is only about who connects to your app isn't enough for that. If your proxy already has such a `treatAsStrong`, take it out before you write `repeats: true`. For the same reason, `exclusive` isn't accepted here.

This also follows from how it works:

- `trust` has to be ranges and nothing else, and `reads` has to be `{ forwardedFor: 1 }`. If the nearest proxy sends a secret, give it an entry of its own, followed by the one that repeats with `required: false`.
- The next proxy in your list can't connect from the same ranges, because hopwalk would take it for one of these. If all its addresses are among them, your app doesn't start.
- `edge: true` is about the address that is left at the end. The addresses of the proxies themselves may be private.

## `awsAlb`

Describes an AWS Application Load Balancer. It comes from `@hopwalk/proxy-aws-alb`.

```ts
import { ipRanges } from "hopwalk";
import { awsAlb } from "@hopwalk/proxy-aws-alb";

export const loadBalancer = awsAlb({
  trust: ipRanges(["10.10.0.0/16"], { exclusive: "only the load balancer may connect" }),
  edge: true,
});
```

It reads the last address of `X-Forwarded-For`, takes the visitor's [`protocol`](result.md#protocol) from `X-Forwarded-Proto`, and recognizes the load balancer's health checks. Besides the [options of every proxy](#options-of-every-proxy), it takes [`allowPort`](#allowport), [`edge`](#edge) and [`repeats`](#repeats), for requests that pass several load balancers in the same subnets.

## `azureFrontDoor`

Describes Azure Front Door. It comes from `@hopwalk/proxy-azure-front-door`, and the list of Front Door's addresses from `@hopwalk/ranges-azure-front-door`.

```ts
import { azureFrontDoor } from "@hopwalk/proxy-azure-front-door";
import { azureFrontDoorRanges } from "@hopwalk/ranges-azure-front-door";

export const frontDoor = azureFrontDoor({
  trust: azureFrontDoorRanges,
  profileId: "a0a0a0a0-bbbb-cccc-dddd-e1e1e1e1e1e1",
});
```

It reads the last address of `X-Forwarded-For`, takes the visitor's [`protocol`](result.md#protocol) from `X-Forwarded-Proto` and the [`host`](result.md#host) from `X-Forwarded-Host`, and knows the `User-Agent` of Front Door's health checks. Besides the [options of every proxy](#options-of-every-proxy), it needs your `profileId`.

That is the Front Door ID of your profile, which [the Azure portal shows](../setups/azure-front-door.md). A request with another ID or with none gives no address, and the stop reason is `OTHER_PROFILE`. `profileId` also takes a list, for [a move to another profile](../setups/azure-front-door.md): a request may then carry any one of the IDs. Take the old one out afterwards. If the list is empty, or if anything in `profileId` isn't such an ID, your app doesn't start.

`azureFrontDoorRangesAsOf` is the day on which the list of addresses was taken.

## `cloudflare`

Describes Cloudflare. It comes from `@hopwalk/proxy-cloudflare`, and the list of Cloudflare's addresses from `@hopwalk/ranges-cloudflare`.

```ts
import { cloudflare, PseudoIpv4 } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";

export const cdn = cloudflare({
  trust: cloudflareRanges,
  zone: { pseudoIpv4: PseudoIpv4.ADD_HEADER },
  workerZones: ["example.com"],
});
```

Besides the [options of every proxy](#options-of-every-proxy), it takes these:

| Option        | Type               | Default               | What it does                                    |
| ------------- | ------------------ | --------------------- | ----------------------------------------------- |
| `zone`        | [an object](#zone) | Cloudflare's defaults | Names the settings you changed in your zone     |
| `workerZones` | list of host names | none                  | Names the zones whose Workers may call your app |

A zone is a domain in Cloudflare. Include your own in `workerZones` if one of your own Workers calls the app.

It also knows the visitor's [`protocol`](result.md#protocol). When Cloudflare connects to your app itself, that is `X-Forwarded-Proto`. Behind another proxy or on a platform such as AWS Lambda it is `CF-Visitor`, because the other header was overwritten on the way.

`cloudflareRangesAsOf` is the day on which the list of addresses was taken.

### `zone`

Some of Cloudflare's settings change which headers your app gets. Leave `zone` out if you never touched them:

- `pseudoIpv4: PseudoIpv4.ADD_HEADER` when Pseudo IPv4 is set to "Add Header"
- `pseudoIpv4: PseudoIpv4.OVERWRITE_HEADERS` when Pseudo IPv4 is set to "Overwrite Headers" (hopwalk then reads an IPv6 visitor from `CF-Connecting-IPv6`)
- `trueClientIp: true` when Cloudflare adds the `True-Client-IP` header
- `removeVisitorIpHeaders: true` when "Remove visitor IP headers" is on (hopwalk then reads `X-Forwarded-For`)

### What you find in `view`

hopwalk compares the address headers that Cloudflare sends, and reports an [anomaly](codes.md#anomalies) when they disagree. You find what they held in `result.at("cloudflare").view`. It is `undefined` when the request didn't come through Cloudflare, so write `view?.worker` and not `view.worker`. These are its fields:

| Field                  | What it holds                                                |
| ---------------------- | ------------------------------------------------------------ |
| `reported`             | The address that hopwalk took                                |
| `connectingIp`         | `CF-Connecting-IP`                                           |
| `connectingIpv6`       | `CF-Connecting-IPv6`                                         |
| `pseudoIpv4`           | The IPv4 address that Cloudflare made up for an IPv6 visitor |
| `trueClientIp`         | `True-Client-IP`                                             |
| `appendedForwardedFor` | The address that Cloudflare added to `X-Forwarded-For`       |
| `worker`               | The zone of the Worker that sent the request                 |

Read any other header, such as `CF-IPCountry`, from the request yourself, and only when there is a `visitor` and `result.at("cloudflare").status` is `ProxyStatus.TRUSTED`. A request that went around Cloudflare can have the same header, written by a stranger, and with [`required: false`](#options-of-every-proxy) it has a `visitor` too. A request from the Worker of another customer did come through Cloudflare, but has no `visitor`. [Other headers from your proxy](../guides/README.md#other-headers-from-your-proxy) has an example.

## `oneOf`

Groups alternatives when each request comes through one of them, such as [one of two CDNs](../setups/several-ways.md#cloudflare-or-fastly) or [one of two ways to your app](../setups/several-ways.md#two-ways-to-your-app).

| Option     | Type                | Default         | What it does                             |
| ---------- | ------------------- | --------------- | ---------------------------------------- |
| `name`     | text                | you must set it | Names the group in the result            |
| `members`  | list                | you must set it | Names the alternatives                   |
| `required` | boolean or function | `true`          | Works as on a proxy, for the whole group |

A member is a proxy, or a list of proxies that stand one behind the other, the nearest to your app first. For a list, hopwalk looks at its first proxy to see whether the request came this way, and then goes on to the others as in `proxies`.

A member can't have a `required` of its own, and neither can the first proxy of a list. The others in the list can.

Exactly one member has to fit. When a request fits two, it gets no address, and the anomaly is [`AMBIGUOUS_PROXY`](codes.md#anomalies). If other members are trusted by their addresses alone, and all addresses of one member are among theirs, that would happen every time, so your app doesn't start. Two members can share their addresses only when you tell them apart by a [`secretHeader`](#secretheader) or a [`credential`](#credential) each. Only one member can use [`exclusiveConnection`](#exclusiveconnection), because it fits every Unix socket and every platform. To tell a socket from a platform, or two platforms from each other, give each member [a `trust` function](../guides/write-a-proxy.md#decide-who-to-trust-with-your-own-code).

In the result, `result.at(name).view?.chosen` is the name of the proxy that the request came through, or `undefined` if it came through none. For a list, it is the name of its first proxy.

## What `trust` takes

| You recognize the proxy by        | Write                                                         | The address is |
| --------------------------------- | ------------------------------------------------------------- | -------------- |
| its addresses                     | `["10.10.0.0/16"]`                                            | `WEAK`         |
| addresses that only it can use    | `ipRanges(["10.10.0.0/16"], { exclusive: "why" })`            | `STRONG`       |
| a secret in a header              | `secretHeader("x-...", secret)`                               | `STRONG`       |
| its addresses and a secret        | `[ipRanges(["10.10.0.0/16"]), secretHeader("x-...", secret)]` | `STRONG`       |
| a certificate or a signature      | `credential("name", check)`                                   | `STRONG`       |
| being alone on a Unix socket      | `exclusiveConnection("why")`                                  | `STRONG`       |
| being the platform that calls you | `exclusiveConnection("why")`                                  | `WEAK`         |

`10.10.0.0/16` is an example and means every address that starts with `10.10.`. [Find the addresses of your proxy](../setups/README.md#find-the-addresses-of-your-proxy) shows what to write instead.

The word `"why"` stands for your own reason. In these places you promise something that hopwalk can't check, so write down why it holds. [How it works](../how-it-works.md#weak-and-strong) explains `WEAK` and `STRONG`.

`cloudflareRanges`, `awsCloudfrontRanges`, `azureFrontDoorRanges` and `fastlyRanges` are plain lists. To combine one with a secret, make it a set first: `[ipRanges(cloudflareRanges), secretHeader("x-...", secret)]`.

### `ipRanges`

Makes a set of addresses from a list of ranges, single addresses and other sets.

```ts
import { ipRanges } from "hopwalk";

const office = ipRanges(["198.51.100.0/24", "2001:db8:1::/48"]);

console.log(office.has("198.51.100.7")); // true
```

[`allowOnly` and `allowAllExcept`](../guides/allow-or-block-addresses.md#let-only-some-addresses-in) take such a set too, or a list like the one above. With `.has(ip)` you ask it in your own code.

As a second argument it takes `{ exclusive: "why" }`, your promise that only the proxy can reach your app from these addresses. That is possible only for private ranges, because anyone might get a public address.

hopwalk refuses a set with more public addresses than an IPv4 `/8` or an IPv6 `/16`, since that is nearly always a mistake.

### `replaceableRanges`

Makes a set like `ipRanges`, for a list that a CDN publishes. Your app can replace the list while it runs, and [Keep a CDN's list up to date](../guides/keep-a-list-up-to-date.md) shows how to download it.

```ts
import { replaceableRanges } from "hopwalk";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";

const ranges = replaceableRanges(cloudflareRanges);

const result = ranges.replace([...cloudflareRanges, "198.51.100.0/24"]);
console.log(result); // { replaced: true, added: ["198.51.100.0/24"], removed: [] }
```

`replace` takes the whole new list and never throws. It keeps the old list and returns `{ replaced: false, message }` in these cases:

- `ipRanges` would refuse the new one too, for example because it is empty or has something else than ranges in it.
- The new one has less than three quarters of the old IPv4 addresses, or of the old IPv6 addresses.
- It has less than three quarters of the old ranges. An old range counts when the new list has all of its addresses, even if it is split now or part of a larger one.
- It adds private or local addresses, such as `10.0.0.0/8` or `100.64.0.0/10`, and the old one had none.

`describeSettings()` shows the list of that moment. Like any list that others share, the set alone makes an address `WEAK`, and there is no `exclusive` for it. You can give it to `trust`, `allowOnly` and `allowAllExcept`, but not to `ipRanges`, which would keep the first list for good.

The checks at start, such as those of [`oneOf`](#oneof), see only the first list. If a later one overlaps with another member of a `oneOf`, the visitors who come through the shared addresses get no address.

### `specialRanges`

Has ready-made sets for addresses with a special meaning. These are the ones you may need:

| Set                                | Which addresses                                                   |
| ---------------------------------- | ----------------------------------------------------------------- |
| `specialRanges.loopback`           | The machine itself: `127.0.0.0/8` and `::1`                       |
| `specialRanges.privateIpv4`        | Private networks, such as `10.0.0.0/8`                            |
| `specialRanges.uniqueLocal`        | Private networks with IPv6                                        |
| `specialRanges.sharedAddressSpace` | `100.64.0.0/10`, which some hosts use inside                      |
| `specialRanges.linkLocal`          | `169.254.0.0/16` and `fe80::/10`, which some hosts use inside too |

The others, such as `multicast` and `documentation`, are there for your own code, for example to recognize an address with `specialRanges.documentation.has(ip)`.

### `secretHeader`

Recognizes a proxy by a secret that it sends in a header with every request. The first argument is the name of the header, and the second is the secret:

```ts
import { Hopwalk, proxy, secretHeader } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "nginx",
      trust: secretHeader("x-nginx-secret", process.env.NGINX_SECRET),
      reads: { forwardedFor: 1 },
    }),
  ],
});
```

To change the secret while your app is in use, give it the new one and the old one as a list, `[process.env.NGINX_SECRET, process.env.OLD_NGINX_SECRET]`. A request with either of them passes. hopwalk skips those that are missing, so the line can stay when the old secret is gone. Spaces and line ends around a secret don't count, so one that your app reads from a file works too.

If there is no secret at all, nobody passes, and a proxy with `required: false` counts as required, although `describeSettings()` says otherwise. Your app and its build still run, and you get the warning [`SECRET_MISSING`](codes.md#warnings) with the first request that needs the secret. One with fewer than 12 characters works, with the warning `SECRET_TOO_SHORT`.

When several proxies stand behind each other, give each one a header and a secret of its own. If the one nearest to your app sends the same secret in the same header as the next one, a visitor who goes around that next one still seems to have come through it, and can make up their address.

If your proxy sends more than the secret, such as the word `Bearer` in front of it, put the whole text into the variable. When your code puts it together, as in `` `Bearer ${process.env.TOKEN}` ``, a missing variable gives `Bearer undefined`, and anyone can send that.

[Check a secret](../guides/write-a-proxy.md#check-a-secret) says how to make a good one.

### `credential`

Recognizes a proxy by something else that only it can send, such as [a client certificate](../guides/write-a-proxy.md#check-a-client-certificate) or [a signature](../guides/write-a-proxy.md#check-a-secret). The first argument is a name for `describeSettings()`, and the second is your check, which must return exactly `true`.

Never look up an address in a list there, as in `ranges.has(address)`. hopwalk takes a `credential` for proof and makes the address `STRONG`, but other customers of a CDN connect from the same addresses. Give the list to `trust` itself.

For a secret in a header there is [`secretHeader`](#secretheader). A check of your own can also look at your framework's request, if you name its type in `requestType`:

```ts
import type { TLSSocket } from "node:tls";
import type { FastifyRequest } from "fastify";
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
      reads: { header: "x-gateway-client" },
    }),
  ],
});
```

Check whose certificate it is, and not only that it is valid. [`authorized`](https://nodejs.org/api/tls.html#tlssocketauthorized) is `true` for every certificate from an authority that your server accepts, so another service with one from there could make up addresses as well. [Check a client certificate](../guides/write-a-proxy.md#check-a-client-certificate) has the whole example, with what your server needs.

### `exclusiveConnection`

Says that nothing but the proxy can connect to your app, and takes your reason as text. Use it for a Unix socket, or on a platform that calls your code, such as [AWS Lambda](../setups/aws-lambda.md#a-load-balancer-that-calls-your-function) or [Vercel](../setups/vercel.md).

It works only for the first proxy, and never on a normal network connection, where anyone may connect. On a Unix socket the address is `STRONG`. On a platform it is `WEAK`, until the connection says [`treatAsStrong`](#options-of-every-proxy).

## What counts as an address

| Text                                            | How hopwalk reads it             |
| ----------------------------------------------- | -------------------------------- |
| `203.0.113.7`, `2001:db8::1`                    | An address                       |
| `::ffff:203.0.113.7`                            | The IPv4 address `203.0.113.7`   |
| `203.0.113.7:443`, `[2001:db8::1]:443`          | An address only with `allowPort` |
| `010.0.0.1`, `127.1`, `fe80::1%eth0`, `unknown` | Not an address                   |

IPv6 addresses come back in their short form, so two equal addresses are also equal as text. `parseIp(text)` applies the same rules in your own code, and returns the address or `undefined`.

A proxy can't report an address that no visitor can have, such as `0.0.0.0` or a multicast address. A private one is refused from `azureFrontDoor` and `cloudflare`, and from a proxy with `edge: true`. That includes an IPv6 address that is made from a private IPv4 address (6to4 or Teredo), such as `2002:7f00:1::`, which holds `127.0.0.1`.
