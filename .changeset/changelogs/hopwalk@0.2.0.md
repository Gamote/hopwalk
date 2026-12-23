## 0.2.0

### Minor Changes

- Fixed a wrong address. You are affected if a proxy has `required: false` and a check that you wrote yourself, with `credential` or as a `trust` function. When that check threw an error or returned a promise, hopwalk went on as if the request hadn't come through the proxy. It did the same when a `trust` function returned something that isn't a check, such as `false`, or called something that its proxy may not use. For a request that did come through the proxy, you got the proxy's own address, sometimes as `STRONG`. Now there is no visitor for such a request. The result has `TRUST_CHECK_ERROR`, as before.

  If your check throws when its header is missing, visitors who come directly get no address any more, unless the check is a `credential` in a list with ranges. Return `false` for them from a `credential`, and `undefined` from a `trust` function. The warning `UNEXPECTED_ERROR` tells you which check failed, and why.

  When `trust` is a list with ranges and a `credential`, hopwalk now asks your check only about an address in the ranges. Every other request gets the answer that it would get with the ranges alone, also at a required proxy. So a broken check gives no `TRUST_CHECK_ERROR` and no warning there any more. If you write the input yourself and its headers can't be read, the reason there is `NOT_TRUSTED` or `NO_CONNECTION` and no longer `INTERNAL_ERROR`, unless something else has to read a header. With `required: false`, visitors who come directly then get their address.

- An address that looks like that of a proxy missing from your settings is now `WEAK` instead of `STRONG`: a private one, when a public one comes before it in `X-Forwarded-For`. When the address itself is `127.0.0.1`, that of any other machine there is enough. `clientWith({ minimumAssurance: Assurance.STRONG })` then returns nothing, so an allow-list for your own network no longer lets every visitor in because of a forgotten proxy. To see that, hopwalk now reads `X-Forwarded-For` for every private address, also when your settings name no proxy, so give `hopwalk.resolve` headers with a `get` function, as its types ask. If you ask for `STRONG` and get no address any more, add that proxy to `proxies`. If the address belongs to a server of yours that calls your API, see [A frontend server that calls your API](https://github.com/Gamote/hopwalk/blob/main/docs/guides/call-another-service.md#a-frontend-server-that-calls-your-api).

- hopwalk reads the standard [`Forwarded`](https://github.com/Gamote/hopwalk/blob/main/docs/reference/settings.md#the-standard-forwarded-header) header. With `reads: { forwarded: 1 }`, the visitor's address and the `protocol` come from the entry that your proxy added, whatever the visitor wrote before it. HAProxy, OpenShift's router and Clever Cloud can write this header. In your own `read`, it is `at.forwarded(1)`.

  A proxy that you read from another header needs `appendsForwarded: false` when one further out uses `forwarded`. `awsAlb` has it built in.

  What you may notice:

  - `PROXY_NOT_IN_SETTINGS` now also comes when only `Forwarded` shows that a proxy is missing from your settings. The address is then `WEAK`, as it is with `X-Forwarded-For`.
  - `explain()` lists `Forwarded` among the headers that no setting reads.
  - On AWS Lambda, a request from a private address that has `Forwarded` in two spellings gets no visitor, as with `X-Forwarded-For`.

- `host` of a result says which of your app's names a visitor asked for. List them in the settings, as in `hosts: ["example.com", "*.example.com"]`, and `host` is one of them or `undefined`. With `hosts: ["*"]` it is any name, and your app has to check it. [The host name](https://github.com/Gamote/hopwalk/blob/main/docs/guides/host-name.md) has examples for each case.

  For a proxy that changes `Host`, name the header in which it writes the visitor's, as in `reads: { forwardedFor: 1, host: "x-forwarded-host" }`. `azureFrontDoor` knows its own, and with `forwarded: 1` hopwalk takes the name from the same entry.

  `headersForNextService()` passes a name from your list on as `X-Forwarded-Host`. Without `hosts` nothing changes, and asking for `host` warns with `HOSTS_MISSING`.

- `at.report(text)` in the `read` of `defineProxy` takes an address that your own code found, such as the one inside the JSON that the [Lambda Web Adapter](https://github.com/Gamote/hopwalk/blob/main/docs/setups/aws-lambda.md#with-the-lambda-web-adapter) sends. hopwalk checks it like the address of any other header.

  Two mistakes with `defineProxy` now stop your app at start:

  - `x-forwarded-for` in `reads.values`, with `FORWARDED_FOR_AS_SINGLE_HEADER`. Write `forwardedFor` with the number of addresses that the proxy adds instead, and read them with `at.forwardedFor` or `at.parsedForwardedFor`.
  - A proxy with only `values` in front of one that reads `X-Forwarded-For`, with `HEADER_READ_BEFORE_POSITIONAL`. If the proxy adds nothing to that header, write `appendsForwardedFor: false` in its `reads`. If it does, write `forwardedFor`.

- Behind a proxy, `request.protocol` now says whether the visitor used `http` or `https`, so secure cookies and redirects work without your framework's `trustProxy`. `awsAlb` and `cloudflare` know their header. For any other proxy, name it as [`protocol` in `reads`](https://github.com/Gamote/hopwalk/blob/main/docs/guides/http-or-https.md). A result has the same `protocol`.

  [`headersForNextService()`](https://github.com/Gamote/hopwalk/blob/main/docs/reference/result.md#headersfornextservice) on a result gives you the headers for another service of yours, with the visitor's address and protocol. When you pass a whole request on, it takes out `X-Forwarded-Host`, `CF-Connecting-IP` and the like, which a visitor can make up.

  What you may have to change:

  - If you use `awsAlb` or `cloudflare` with the Fastify or the Express adapter, `request.protocol` was `http` for every visitor, and is now `https` for those who use it. In Express the same goes for `req.secure`. Remove what your app did to work around that. If it sends visitors from `http` to `https`, leave out the route of your health check.
  - If you turned on `trustProxy` or `trust proxy` for the protocol, turn it off, because it can also let visitors choose the host. While it is on, hopwalk's answer comes first. That is `http` for a visitor from a CDN's range that your address list doesn't have, when the CDN connects straight to your app over `http`, so update the list as well.
  - If your app answers `request.protocol` itself, with `decorateRequest` in Fastify, on `app.request` in Express or on each request before the adapter, hopwalk's answer comes first where it has one. A property that can't be redefined stays as it is.
  - If your app made `request.protocol` writable and assigns it after the adapter, remove that line, because it now throws an error.

  When a proxy should name the protocol and doesn't, reading it warns once with `PROTOCOL_MISSING`. `describeSettings()` and `explain()` have one more line about the protocol.

- Fixed a wrong address. You are affected if a proxy with `required: false`, or with a function there, isn't the last one in `proxies`, as in `[loadBalancer, innerProxy, cloudflare]` where `innerProxy` is optional. For a request that didn't come through the optional proxy, 0.1.1 never looked at the proxies after it. `clientWith` then gave you the address of the next proxy instead of the visitor's, as fully trusted and sometimes as `STRONG`. A request that went around a required proxy further out was accepted too, without `REQUIRED_PROXY_NOT_TRUSTED`.

  hopwalk now goes on as if the optional proxy weren't in the list. If you get no address any more for some requests, they don't come through a proxy that your settings require. Check the `trust` of the proxies after the optional one as well, because it now counts. `stoppedAt` names an optional proxy only when no later one was used, and `at.isFirst` is `true` for the proxy that the connection comes from.

- Your app no longer starts when a member of a `oneOf` can never be chosen, because all its addresses also belong to one or more other members that are trusted by their addresses alone. Every request that came through it was refused before, with `AMBIGUOUS_PROXY`, even if this member checks a secret as well. If you get the new error `ONE_OF_MEMBER_UNREACHABLE`, correct the ranges of the members that its message names. If they really connect from the same addresses, let each send a secret of its own, and check it with a `credential`. Ranges that overlap only in part still start, and so do members with the same ranges and a secret each.

  It also no longer starts when two members of a `oneOf` use `exclusiveConnection`, with the same error. `exclusiveConnection` fits every Unix socket and every platform, so every request that came that way was refused. If the `oneOf` has a third member or `required: false`, requests over TCP got their address until now, and still your app no longer starts. Let one member stand for both. You can also tell a Unix socket from a platform, or two platforms from each other, with [a `trust` function](https://github.com/Gamote/hopwalk/blob/main/docs/guides/write-a-proxy.md#decide-who-to-trust-with-your-own-code) in each member. Two Unix sockets look the same to hopwalk, so if they need different settings, run an app for each.

  A gap between two members, as in `[a, , b]`, now stops your app as well, with `INVALID_OPTION`. Before, every request that came to it got no address.

### Patch Changes

- A new anomaly, `HEADER_WITHOUT_ITS_PROXY`, for a proxy with `required: false`: one of its headers came, but the request didn't come from that proxy. Many of them at once usually mean that your list of its addresses is out of date. The address in the result stays the same.

- A new warning, `FRAMEWORK_COUNTS_PROXIES`, for a number in Express's `trust proxy` or Fastify's `trustProxy`. Express then never checks who connects, and Fastify gives you your proxy's address. If you write an adapter, `createAdapter` takes `countsProxies` for it.

- When you write the input yourself, an empty `address` of the connection now means that there is none. Until now you got no address and the reason `INTERNAL_ERROR`. Some requests that had no visitor have one now, because a proxy names it that you trust by a secret or by a check of your own, or on a platform by `exclusiveConnection`. In every other case there is still nobody. The reason is `NO_CONNECTION`, or `REPORT_MISSING` when such a proxy names no address. The same goes for an event with an empty `sourceIp` in `awsLambdaInput`.

- `rateLimitKey()` on a result gives your rate limit the right key for every request, also for one without a visitor: `keyGenerator: (request) => hopwalkFastify.resolve(request).rateLimitKey()`. Someone who goes around one of your proxies then uses up only their own limit, and IPv6 addresses count by their network. It never throws: for a size that no network has, it uses the usual one and warns once with `RATE_LIMIT_SIZE_INVALID`. If you copied the `keyGenerator` from [Limit requests](https://github.com/Gamote/hopwalk/blob/main/docs/guides/limit-requests.md), replace it with this line. The keys of IPv6 visitors and of requests without a visitor look different then, so their counters start again once.

  `ipNetwork("203.0.113.7", { ipv4: 24, ipv6: 48 })` returns `203.0.113.0/24`, for a log that shouldn't hold whole addresses.

- The warnings about Express's `trust proxy` no longer get lost when the first request opens a WebSocket. Express never sees that request, so hopwalk now asks again with the next one. In Fastify, the warnings about `trustProxy` no longer get lost when an app that doesn't register the adapter asks it first. If you write an adapter, `trustsEveryProxy` and `countsProxies` may return `undefined` for a request that can't tell.

  `ADAPTER_REGISTERED_LATE` now also says when you can ignore it for a WebSocket.

- `replaceableRanges(cloudflareRanges)` makes a set whose list your app can replace while it runs, with `ranges.replace(newList)`. So a new range of your CDN counts without a new version of the package and without a restart. hopwalk checks the new list first, and keeps the old one when the download was broken, was another vendor's or had lost more than a quarter of the addresses or of the ranges. [Keep a CDN's list up to date](https://github.com/Gamote/hopwalk/blob/main/docs/guides/keep-a-list-up-to-date.md) has the code for Cloudflare, CloudFront and Fastly.

- The message of every warning and every `HopwalkConfigError` now ends with a link to its code in the documentation. When a request stops, `explain()` links to the part of Troubleshooting that says what to do.

- A new warning, `MOST_REQUESTS_WITHOUT_ADDRESS`, tells you when more than half of the requests that name a visitor end without an address, for example after your load balancer got new addresses. It says where they stopped and names up to three private addresses that connected. It is the only warning that comes again, at most every 10 minutes, for as long as it is true.

- A new warning, `PROXY_NOT_IN_SETTINGS`, tells you when a proxy is missing from your settings, be it the only one or another one further out. It names the address and says what to add.

- A new warning, `INPUT_UNREADABLE`, for a `resolve` that gets something it can't work with. For an adapter that is `undefined`, or `request.raw` in Fastify. For `hopwalk.resolve` it is a whole request, for example, a `connection.kind` that isn't one of `ConnectionKind`, or an address that isn't text. Until now you got a result without a visitor and no word about it, or the advice to register the adapter earlier, which couldn't help.

- A proxy can now repeat: with `repeats: true` on `proxy`, `awsAlb` or `defineProxy`, requests may pass any number of your proxies in the same network, as in a Kubernetes cluster. Until now each needed an entry of its own, and one more than you listed was taken for the visitor. The address is `WEAK`, unless `treatAsStrong` says that nothing else has an address there. Read [when it is safe](https://github.com/Gamote/hopwalk/blob/main/docs/reference/settings.md#repeats) first: the outermost proxy has to see the visitor's own address.

- A proxy with `edge: true` no longer accepts an IPv6 address that is made from a private IPv4 address (6to4), such as `2002:7f00:1::`, which holds `127.0.0.1`. The same goes for `cloudflare`.

- A result has a `visitor` now: whoever made the request, or `undefined` when a check failed or the address isn't strong enough. So a route needs only `const { visitor } = hopwalkFastify.resolve(request)`. How strong the address has to be is a setting, [`minimumAssurance`](https://github.com/Gamote/hopwalk/blob/main/docs/reference/settings.md#minimumassurance). It is `STRONG` when you leave it out, so write `minimumAssurance: Assurance.WEAK` behind a CDN or on a platform such as Lambda. `clientWith` gives the same answers as before.

  `describeSettings()` has one more line at the end, which says how strong an address has to be for `visitor`.

- `ASSURANCE_UNREACHABLE` now also comes when only some visitors can never have a `STRONG` address, such as those who come through a CDN with `required: false`. It names the proxy, once for each. It also comes when a `trust` function of your own made a visitor's address `WEAK` where you ask for `STRONG`. Before, `clientWith` returned nothing in both cases without a word.

- The Fastify and Express adapters have two new functions for lists of addresses, and so has `createAdapter`. `hopwalkFastify.allowOnly(["198.51.100.0/24"])` lets only these addresses in, and asks for a `STRONG` one, whatever your settings say. If they can't give that, your app doesn't start. `hopwalkFastify.allowAllExcept(["203.0.113.0/24"])` keeps addresses out, and refuses requests without a visitor as well, so that nobody gets in by going around your proxy. A refused request ends with the status 403, and your log says why. The error has that status as `status` and as `statusCode`, so an error handler of your own that reads only one of them answers with a 403 too.

  [Allow or block addresses](https://github.com/Gamote/hopwalk/blob/main/docs/guides/allow-or-block-addresses.md#let-only-some-addresses-in) shows both. A hook that you copied from there keeps working. If you wrote a block list yourself, make sure that it refuses a request without a visitor.

- `explain()` now names the address headers that arrived and that no proxy in your settings reads, such as `cf-connecting-ip` or `x-real-ip`. That helps you find a missing proxy, or the header that yours uses.

- `secretHeader("x-nginx-secret", process.env.NGINX_SECRET)` trusts a proxy by a secret that it sends in a header, so that you don't write the check yourself. When the secret is missing, nobody who comes through that proxy gets an address, and you get the new warning `SECRET_MISSING`. A secret with fewer than 12 characters works, with the new warning `SECRET_TOO_SHORT`. While you change the secret, give it the new one and the old one as a list. [Check a secret](https://github.com/Gamote/hopwalk/blob/main/docs/guides/write-a-proxy.md#check-a-secret) shows how to use it.

- A proxy with `edge: true` no longer accepts a Teredo address that is made from a private IPv4 address, such as `2001:0:4136:e378:8000:63bf:80ff:fffe`, which holds `127.0.0.1`. The same goes for `cloudflare`.

- If a proxy of yours writes a standard `Forwarded` header, such as `for=203.0.113.7`, and your settings read it with `reads: { header: "forwarded" }`, you get no address. `explain()` now says why, and leads to `reads: { forwarded: 1 }`, which reads such entries.

- A new warning, `FORWARDED_FOR_TOO_HIGH`, tells you when a proxy adds fewer addresses to `X-Forwarded-For` than its `forwardedFor` says. With such a number, a visitor who sends a made-up header can choose their address.

- Two errors in `trust` now say what to write. For `trust: ["loopback"]`, a name from Express and Fastify, it is `specialRanges.loopback`. For several ranges in one text, as in `"10.0.0.0/8,172.16.0.0/12"`, it is a text for each range.

- A member of a `oneOf` can now be a list of proxies, for an app that requests can reach in two ways: `members: [[loadBalancer, cloudflare], gateway]`. Every proxy of the list is required, unless you mark one as `required: false`. So a request that goes around Cloudflare is refused, which `cloudflare` with `required: false` behind both ways doesn't notice. See [Two ways to your app](https://github.com/Gamote/hopwalk/blob/main/docs/setups/several-ways.md#two-ways-to-your-app).
