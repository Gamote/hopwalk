# Codes

hopwalk uses short codes to say what happened, so that you can search for them in your logs. These are the kinds:

| Kind                                          | Where you see it               | In your code          |
| --------------------------------------------- | ------------------------------ | --------------------- |
| [Anomalies](#anomalies)                       | `result.anomalies`             | `AnomalyCode`         |
| [Stop reasons](#stop-reasons)                 | `result.stoppedAt`             | `StopReason`          |
| [Warnings](#warnings)                         | `onWarning`, or the console    | `WarningCode`         |
| [Refused requests](#refused-requests)         | the error in your log          | `AccessRefusedReason` |
| [Configuration errors](#configuration-errors) | the error when your app starts | `ConfigErrorCode`     |

The message of a warning or an error ends with a link to its line on this page. For a stop reason, `explain()` links to Troubleshooting, and so does `MOST_REQUESTS_WITHOUT_ADDRESS`.

The last column names the constants that `hopwalk` exports. Compare with `StopReason.NOT_TRUSTED` instead of the text, and a typo won't compile.

## Anomalies

An anomaly is something wrong or unusual about a request. Each one belongs to one of three classes, which tell you how serious it is.

The codes that only the Cloudflare proxy gives are in `CloudflareAnomalyCode`, from `@hopwalk/proxy-cloudflare`.

### `INTEGRITY`

Something is wrong, and you get no visitor, apart from the three exceptions below the table. Set an alert on a sudden rise.

| Code                                                                     | What happened                                                                           |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `REQUIRED_PROXY_NOT_TRUSTED` <a name="required_proxy_not_trusted"></a>   | The request didn't come through one of your proxies.                                    |
| `REPORT_MISSING` <a name="report_missing"></a>                           | The address isn't where the proxy should have written it.                               |
| `REPORT_INVALID` <a name="report_invalid"></a>                           | A proxy sent something that isn't one valid address.                                    |
| `AMBIGUOUS_PROXY` <a name="ambiguous_proxy"></a>                         | Two members of a `oneOf` are trusted at the same time.                                  |
| `TRUST_CHECK_ERROR` <a name="trust_check_error"></a>                     | A function you wrote for a proxy threw an error, or returned something it may not.      |
| `PROXY_HEADER_UNREAD` <a name="proxy_header_unread"></a>                 | A PROXY protocol address came, but your settings don't read one from whoever connected. |
| `HEADER_WITHOUT_ITS_PROXY` <a name="header_without_its_proxy"></a>       | A header of an optional proxy came, but not from that proxy.                            |
| `INTERNAL_ERROR` <a name="internal_error"></a>                           | hopwalk couldn't read the request.                                                      |
| `CLOUDFLARE_HEADERS_DISAGREE` <a name="cloudflare_headers_disagree"></a> | Cloudflare's headers don't all hold the same address.                                   |
| `FOREIGN_WORKER` <a name="foreign_worker"></a>                           | The request comes from a Worker whose zone isn't in `workerZones`.                      |

`REPORT_MISSING` means that the header isn't there, that `X-Forwarded-For` has fewer addresses than `forwardedFor` says, or that the entry in [`Forwarded`](settings.md#the-standard-forwarded-header) names no address. `REPORT_INVALID` also appears when `azureFrontDoor` stops with `OTHER_PROFILE`, or [your own proxy](../guides/write-a-proxy.md) with one of its own reasons.

After `CLOUDFLARE_HEADERS_DISAGREE` you still get the address from `CF-Connecting-IP`. Often the reason is a Worker that calls your app directly. In a test, it is usually a missing header, because Cloudflare sends the address in `X-Forwarded-For` as well. You also still get the address when the function that failed with `TRUST_CHECK_ERROR` was a `view`, when another member of the `oneOf` fitted, or when your `required` function lets the request skip the proxy.

After `HEADER_WITHOUT_ITS_PROXY` you get the address of whoever sent the request. That is right for a visitor who came directly and wrote the header themselves. If one of your proxy's ranges is missing, it is the proxy's own address, and [Troubleshooting](../guides/troubleshooting.md#header_without_its_proxy) shows how to tell the two apart. The anomaly is about proxies with `required: false`. It leaves out `X-Forwarded-For`, `X-Real-IP`, `X-Client-IP` and `True-Client-IP`, because many products write those.

### `SUSPICIOUS`

Someone sent something odd, but the address is still right, unless there is an `INTEGRITY` anomaly as well.

| Code                                                                       | What happened                                                      |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `DUPLICATE_HEADER` <a name="duplicate_header"></a>                         | A header that should hold one address came with several.           |
| `UNEXPECTED_CLOUDFLARE_HEADER` <a name="unexpected_cloudflare_header"></a> | A header came that your `zone` settings don't produce. Check them. |

### `INFO`

Nothing is wrong, but the request doesn't come from a visitor, so you get none.

| Code                                                 | What happened                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------- |
| `STARTED_AT_PROXY` <a name="started_at_proxy"></a>   | The request is the proxy's own health check.                        |
| `CLOUDFLARE_WORKER` <a name="cloudflare_worker"></a> | Another Cloudflare customer's Worker sent the request to your zone. |

Cloudflare gives all such Workers the address `2a06:98c0:3600::103`.

## Stop reasons

A stop reason says why hopwalk couldn't follow the request to its end. [Troubleshooting](../guides/troubleshooting.md#i-get-no-address) tells you what to do about each one.

| Code               | What happened                                          |
| ------------------ | ------------------------------------------------------ |
| `NOT_TRUSTED`      | The address isn't the proxy's.                         |
| `REPORT_MISSING`   | The address isn't where `reads` says.                  |
| `REPORT_INVALID`   | What the proxy sent isn't one valid address.           |
| `STARTED_AT_PROXY` | The request is the proxy's own health check.           |
| `NO_CONNECTION`    | The connection has no address, or an empty one.        |
| `AMBIGUOUS_PROXY`  | Two members of a `oneOf` are trusted at the same time. |
| `INTERNAL_ERROR`   | hopwalk couldn't read the request.                     |

`azureFrontDoor` has one more, `OTHER_PROFILE`: the request didn't come with the ID of [your own Front Door](../setups/azure-front-door.md).

## Warnings

A warning tells you about a mistake in your code or your settings. You get each one once, or once for each function, proxy or size that its message names. Only `MOST_REQUESTS_WITHOUT_ADDRESS` comes again for as long as it is true, and [Troubleshooting](../guides/troubleshooting.md#i-see-a-warning) says how to fix it.

| Code                                                                         | What it means                                                      |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `ASSURANCE_UNREACHABLE` <a name="assurance_unreachable"></a>                 | You ask for a `STRONG` address where your settings can't give one. |
| `ADAPTER_REGISTERED_LATE` <a name="adapter_registered_late"></a>             | A request came that the adapter didn't see arrive.                 |
| `INPUT_UNREADABLE` <a name="input_unreadable"></a>                           | `resolve` got something that isn't a request or an input.          |
| `FRAMEWORK_TRUSTS_EVERY_PROXY` <a name="framework_trusts_every_proxy"></a>   | Your framework's own `request.ip` is whatever the visitor writes.  |
| `FRAMEWORK_COUNTS_PROXIES` <a name="framework_counts_proxies"></a>           | Your framework trusts a number of proxies, whoever connects.       |
| `UNEXPECTED_ERROR` <a name="unexpected_error"></a>                           | A function you gave hopwalk failed, and the warning has its error. |
| `PROXY_NOT_IN_SETTINGS` <a name="proxy_not_in_settings"></a>                 | A proxy seems to be missing from your settings.                    |
| `PROTOCOL_MISSING` <a name="protocol_missing"></a>                           | A proxy doesn't say whether a visitor used `http` or `https`.      |
| `HOSTS_MISSING` <a name="hosts_missing"></a>                                 | Your app asks for `host`, but your settings have no `hosts`.       |
| `SECRET_MISSING` <a name="secret_missing"></a>                               | Your app has no secret to compare a header with.                   |
| `SECRET_TOO_SHORT` <a name="secret_too_short"></a>                           | A secret has fewer than 12 characters, so others can guess it.     |
| `RATE_LIMIT_SIZE_INVALID` <a name="rate_limit_size_invalid"></a>             | You gave `rateLimitKey` a size that no network has.                |
| `FORWARDED_FOR_TOO_HIGH` <a name="forwarded_for_too_high"></a>               | A proxy adds fewer addresses than your settings say.               |
| `MOST_REQUESTS_WITHOUT_ADDRESS` <a name="most_requests_without_address"></a> | More than half of the requests end without an address.             |

`ASSURANCE_UNREACHABLE` is about every visitor, or only about those who come through the proxy that the message names. If the `trust` of that proxy is [a function of yours](../guides/write-a-proxy.md#decide-who-to-trust-with-your-own-code), it is only about those whose address your function made `WEAK`. If you want to refuse them, change nothing. Otherwise [the page on Cloudflare](../setups/cloudflare.md#make-cloudflares-address-strong) shows how a CDN's address becomes `STRONG`. For `visitor` you ask for `STRONG` until you write [`minimumAssurance: Assurance.WEAK`](settings.md#minimumassurance) in the settings.

`PROXY_NOT_IN_SETTINGS` also comes when a server of yours calls your API for a visitor. [A frontend server that calls your API](../guides/call-another-service.md#a-frontend-server-that-calls-your-api) shows the settings for it. In both cases the address is only `WEAK`.

`SECRET_MISSING` is about a [`secretHeader`](settings.md#secretheader) in your settings. It comes with the first request that needs the secret, and not when your app starts, because the build of an app often runs without its secrets. Until your app has the secret, nobody who comes through that proxy gets an address. If the proxy has `required: false`, nobody who comes directly gets one either, because hopwalk could otherwise take the proxy itself for a visitor. After `SECRET_TOO_SHORT` everything works, but whoever guesses the secret can pass for your proxy.

`FORWARDED_FOR_TOO_HIGH` is about the number in `forwardedFor` or `forwarded`. Correct it soon, because a visitor can [choose their address](settings.md#reads) until then.

`MOST_REQUESTS_WITHOUT_ADDRESS` comes at most every 10 minutes, and only once 20 requests were counted. hopwalk counts those that have `X-Forwarded-For` or another header that your settings read, because health checks usually have neither. So it doesn't notice a proxy that sends no such header at all, but each of its requests has `REPORT_MISSING`. An app without proxies in its settings never gets this warning.

## Refused requests

When [a list of addresses](../guides/allow-or-block-addresses.md#let-only-some-addresses-in) refuses a request, the request ends with an `AccessRefusedError`. It has the status 403, as `status` and as `statusCode`, because some error handlers read only one of the two. `expose` is `true`, which tells them that a visitor may read its message, "Forbidden". Its `reason` is one of these:

| Code          | Why the request was refused                                            |
| ------------- | ---------------------------------------------------------------------- |
| `NO_VISITOR`  | A check failed on the way, so hopwalk doesn't know who the visitor is. |
| `TOO_WEAK`    | The address is only `WEAK`, and the list asks for `STRONG`.            |
| `NOT_IN_LIST` | The address isn't in the list of `allowOnly`.                          |
| `BLOCKED`     | The address is in the list of `allowAllExcept`.                        |

After `NO_VISITOR`, [`explain()`](../guides/troubleshooting.md#i-get-no-address) says which check failed. It is also what a health check gets, because it has no visitor. `TOO_WEAK` comes when only some of your visitors can have a `STRONG` address, such as those who don't come through an optional CDN.

The error also has the address, as `clientIp`. After `NO_VISITOR` it is the last one that hopwalk could believe, which can be a proxy's, and it is empty when there is none or when a proxy [objected](../guides/write-a-proxy.md#read-the-address-with-your-own-code) to it. A `WEAK` one can be made up, so don't block an address only because you see it here.

## Configuration errors

hopwalk throws a `HopwalkConfigError` when your app starts with settings that can't work. Its message names the mistake, and its `code` is one of these.

In a list of addresses:

| Code                                                         | What is wrong                                                                   |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `INVALID_RANGE` <a name="invalid_range"></a>                 | A range can't be read, or doesn't begin at its first address, as `10.0.0.5/24`. |
| `RANGE_TOO_WIDE` <a name="range_too_wide"></a>               | The set has more public addresses than an IPv4 `/8` or an IPv6 `/16`.           |
| `EMPTY_RANGES` <a name="empty_ranges"></a>                   | The list for `ipRanges`, `allowOnly` or `allowAllExcept` is empty.              |
| `EXCLUSIVE_NOT_PRIVATE` <a name="exclusive_not_private"></a> | `exclusive` is used for public ranges, which others can have.                   |

You also get `INVALID_RANGE` when you give a set from [`replaceableRanges`](settings.md#replaceableranges) to `ipRanges`.

In `trust`:

| Code                                                           | What is wrong                                                              |
| -------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `INVALID_TRUST` <a name="invalid_trust"></a>                   | `trust` is missing, or isn't [one of these](settings.md#what-trust-takes). |
| `EMPTY_TRUST` <a name="empty_trust"></a>                       | The list is empty. Often an environment variable isn't set.                |
| `TRUST_TWO_RANGE_SETS` <a name="trust_two_range_sets"></a>     | There are two `ipRanges` in one list. Write `ipRanges([a, b])` instead.    |
| `CONNECTION_WITH_OTHERS` <a name="connection_with_others"></a> | `exclusiveConnection` is inside a list, but it has to stand alone.         |

`INVALID_TRUST` also comes when `secretHeader` gets a promise, a function or a number instead of the secret itself.

In what a proxy reads, and the order of the proxies:

| Code                                                                               | What is wrong                                                                       |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `FIRST_PROXY_ONLY` <a name="first_proxy_only"></a>                                 | `exclusiveConnection`, `proxyProtocol` or `healthCheck` isn't on the first proxy.   |
| `FORWARDED_FOR_AS_SINGLE_HEADER` <a name="forwarded_for_as_single_header"></a>     | `X-Forwarded-For` is given as a `header` or as text. Use `forwardedFor`.            |
| `CONTRADICTORY_READS` <a name="contradictory_reads"></a>                           | Two options can't go together, as `forwardedFor` with `appendsForwardedFor: false`. |
| `POSITIONAL_READ_BEYOND` <a name="positional_read_beyond"></a>                     | A proxy with `forwardedFor` or `forwarded` comes after the outermost one.           |
| `HEADER_READ_BEFORE_POSITIONAL` <a name="header_read_before_positional"></a>       | A proxy may add to a header that the settings read only for one further out.        |
| `INVALID_HEALTH_CHECK` <a name="invalid_health_check"></a>                         | The `userAgent` can never match.                                                    |
| `HEALTH_CHECK_WITH_PROXY_PROTOCOL` <a name="health_check_with_proxy_protocol"></a> | `healthCheck` is used together with `proxyProtocol`.                                |

With `POSITIONAL_READ_BEYOND`, your list is probably in the wrong order, as in `[cloudflare, loadBalancer]`. The proxy nearest to your app comes first, so write `[loadBalancer, cloudflare]`. The outermost proxy is `azureFrontDoor`, `cloudflare`, or the one with `edge`. `awsAlb` and every proxy with `forwardedFor` read `X-Forwarded-For`.

`FORWARDED_FOR_AS_SINGLE_HEADER` also comes for `x-forwarded-for` in the `values` of `defineProxy`. Declare `forwardedFor` with the number of addresses that the proxy adds, and look at them with [`at.parsedForwardedFor`](../guides/write-a-proxy.md#read-the-address-with-your-own-code). Only those are certain, since a visitor can write everything before them.

`HEADER_READ_BEFORE_POSITIONAL` is about the proxy with its own header, given as `header`, or in the `headers` or `values` of `defineProxy`. If it adds an address to `X-Forwarded-For` as well, use `forwardedFor` for it. If it adds none, write `appendsForwardedFor: false` next to the `header`. The same goes for `Forwarded`, with `forwarded` and `appendsForwarded: false`, when a proxy further out is read with `forwarded`. `azureFrontDoor` reads `X-Forwarded-For` too, and so does `cloudflare`, because hopwalk compares that header with Cloudflare's own.

Everywhere else:

| Code                                                                         | What is wrong                                                         |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `ONE_OF_TOO_SMALL` <a name="one_of_too_small"></a>                           | A `oneOf` has fewer than two members.                                 |
| `ONE_OF_MEMBER_REQUIRED` <a name="one_of_member_required"></a>               | A member of a `oneOf` has its own `required`. Put it on the `oneOf`.  |
| `ONE_OF_MEMBER_UNREACHABLE` <a name="one_of_member_unreachable"></a>         | A member of a `oneOf` can never be chosen, because others always fit. |
| `DUPLICATE_NAME` <a name="duplicate_name"></a>                               | Two proxies, or two credentials of one proxy, have the same name.     |
| `INVALID_NAME` <a name="invalid_name"></a>                                   | A name has a space or another character that isn't allowed.           |
| `INVALID_REASON` <a name="invalid_reason"></a>                               | A reason is empty, or an address stands in its place.                 |
| `CODE_CONFLICT` <a name="code_conflict"></a>                                 | Your own proxy uses a code that hopwalk or another proxy already has. |
| `INVALID_OPTION` <a name="invalid_option"></a>                               | Another option has the wrong type, or can never work.                 |
| `MINIMUM_ASSURANCE_UNREACHABLE` <a name="minimum_assurance_unreachable"></a> | You ask for `STRONG`, and your settings can't give that.              |

`MINIMUM_ASSURANCE_UNREACHABLE` comes when `minimumAssurance` in your settings is `STRONG`, or from `allowOnly`, which asks for `STRONG` by itself. Look at the proxies that the message names. Write `minimumAssurance: Assurance.WEAK` there if [that is enough](../how-it-works.md#weak-and-strong), or [make their addresses `STRONG`](settings.md#what-trust-takes).

After `ONE_OF_MEMBER_UNREACHABLE`, look for a range that is too wide or that you wrote twice, in the members that the message names. If these proxies really connect from the same addresses, tell them apart by [a secret of each](settings.md#oneof). A secret for only one of them isn't enough, because the others are still trusted by their addresses. If the message names two members with `exclusiveConnection`, let one member stand for both, or tell them apart with [a `trust` function](../guides/write-a-proxy.md#decide-who-to-trust-with-your-own-code) in each. Two Unix sockets look the same to hopwalk, so if they need different settings, run an app for each.

You also get `INVALID_OPTION` when `repeats` stands on a proxy [that can't have it](settings.md#repeats), or when all addresses of the next proxy in your list belong to the one that repeats. You get `DUPLICATE_NAME` for a proxy named `connection`, because hopwalk uses that name itself. `INVALID_NAME` can also be about `workerZones`, when an entry isn't a host name.
