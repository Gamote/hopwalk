## 0.2.0

### Minor Changes

- Fixed a wrong address. You are affected if a proxy has `required: false` and a check that you wrote yourself, with `credential` or as a `trust` function. When that check threw an error or returned a promise, hopwalk went on as if the request hadn't come through the proxy. It did the same when a `trust` function returned something that isn't a check, such as `false`, or called something that its proxy may not use. For a request that did come through the proxy, you got the proxy's own address, sometimes as `STRONG`. Now there is no visitor for such a request. The result has `TRUST_CHECK_ERROR`, as before.

  If your check throws when its header is missing, visitors who come directly get no address any more, unless the check is a `credential` in a list with ranges. Return `false` for them from a `credential`, and `undefined` from a `trust` function. The warning `UNEXPECTED_ERROR` tells you which check failed, and why.

  When `trust` is a list with ranges and a `credential`, hopwalk now asks your check only about an address in the ranges. Every other request gets the answer that it would get with the ranges alone, also at a required proxy. So a broken check gives no `TRUST_CHECK_ERROR` and no warning there any more. If you write the input yourself and its headers can't be read, the reason there is `NOT_TRUSTED` or `NO_CONNECTION` and no longer `INTERNAL_ERROR`, unless something else has to read a header. With `required: false`, visitors who come directly then get their address.

- An address that looks like that of a proxy missing from your settings is now `WEAK` instead of `STRONG`: a private one, when a public one comes before it in `X-Forwarded-For`. When the address itself is `127.0.0.1`, that of any other machine there is enough. `clientWith({ minimumAssurance: Assurance.STRONG })` then returns nothing, so an allow-list for your own network no longer lets every visitor in because of a forgotten proxy. To see that, hopwalk now reads `X-Forwarded-For` for every private address, also when your settings name no proxy, so give `hopwalk.resolve` headers with a `get` function, as its types ask. If you ask for `STRONG` and get no address any more, add that proxy to `proxies`. If the address belongs to a server of yours that calls your API, see [A frontend server that calls your API](https://github.com/Gamote/hopwalk/blob/main/docs/guides/call-another-service.md#a-frontend-server-that-calls-your-api).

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

- A new warning, `FRAMEWORK_COUNTS_PROXIES`, for a number in Express's `trust proxy` or Fastify's `trustProxy`. Express then never checks who connects, and Fastify gives you your proxy's address. If you write an adapter, `createAdapter` takes `countsProxies` for it.

- The warnings about Express's `trust proxy` no longer get lost when the first request opens a WebSocket. Express never sees that request, so hopwalk now asks again with the next one. In Fastify, the warnings about `trustProxy` no longer get lost when an app that doesn't register the adapter asks it first. If you write an adapter, `trustsEveryProxy` and `countsProxies` may return `undefined` for a request that can't tell.

  `ADAPTER_REGISTERED_LATE` now also says when you can ignore it for a WebSocket.

- The Fastify and Express adapters have two new functions for lists of addresses, and so has `createAdapter`. `hopwalkFastify.allowOnly(["198.51.100.0/24"])` lets only these addresses in, and asks for a `STRONG` one, whatever your settings say. If they can't give that, your app doesn't start. `hopwalkFastify.allowAllExcept(["203.0.113.0/24"])` keeps addresses out, and refuses requests without a visitor as well, so that nobody gets in by going around your proxy. A refused request ends with the status 403, and your log says why. The error has that status as `status` and as `statusCode`, so an error handler of your own that reads only one of them answers with a 403 too.

  [Allow or block addresses](https://github.com/Gamote/hopwalk/blob/main/docs/guides/allow-or-block-addresses.md#let-only-some-addresses-in) shows both. A hook that you copied from there keeps working. If you wrote a block list yourself, make sure that it refuses a request without a visitor.

- For a request over HTTP/2, `headers.get("host")` in a check of yours now gives the name of the site that the visitor asked for. It was `null` in Node and in Deno. When a visitor sends two different names, you get both, separated by a comma.

- Updated dependencies:
  - @hopwalk/adapter-node@0.2.0
  - hopwalk@0.2.0
