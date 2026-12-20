# Codes

hopwalk uses short codes to say what happened, so that you can search for them in your logs. There are four kinds:

| Kind                                          | Where you see it               | In your code      |
| --------------------------------------------- | ------------------------------ | ----------------- |
| [Anomalies](#anomalies)                       | `result.anomalies`             | `AnomalyCode`     |
| [Stop reasons](#stop-reasons)                 | `result.stoppedAt`             | `StopReason`      |
| [Warnings](#warnings)                         | `onWarning`, or the console    | `WarningCode`     |
| [Configuration errors](#configuration-errors) | the error when your app starts | `ConfigErrorCode` |

The last column names the constants that `hopwalk` exports. Compare with `StopReason.NOT_TRUSTED` instead of the text, and a typo won't compile.

## Anomalies

An anomaly is something wrong or unusual about a request. Each one belongs to one of three classes, which tell you how serious it is.

The codes that only the Cloudflare proxy gives are in `CloudflareAnomalyCode`, from `@hopwalk/proxy-cloudflare`.

### `INTEGRITY`

Something is wrong, and `clientWith` returns nothing, apart from the two exceptions below the table. Set an alert on a sudden rise.

| Code                          | What happened                                                           |
| ----------------------------- | ----------------------------------------------------------------------- |
| `REQUIRED_PROXY_NOT_TRUSTED`  | The request didn't come through one of your proxies.                    |
| `REPORT_MISSING`              | The address isn't where the proxy should have written it.               |
| `REPORT_INVALID`              | A proxy sent something that isn't one valid address.                    |
| `AMBIGUOUS_PROXY`             | Two members of a `oneOf` are trusted at the same time.                  |
| `TRUST_CHECK_ERROR`           | A function you wrote for a proxy threw an error or returned a promise.  |
| `PROXY_HEADER_UNREAD`         | There is a PROXY protocol address, but the first proxy doesn't read it. |
| `INTERNAL_ERROR`              | hopwalk couldn't read the request.                                      |
| `CLOUDFLARE_HEADERS_DISAGREE` | Cloudflare's headers don't all hold the same address.                   |
| `FOREIGN_WORKER`              | The request comes from a Worker whose zone isn't in `workerZones`.      |

`REPORT_MISSING` means that the header isn't there, or that `X-Forwarded-For` has fewer addresses than `forwardedFor` says. `REPORT_INVALID` also appears when [your own proxy](../guides/write-a-proxy.md) stops with one of its own reasons.

After `CLOUDFLARE_HEADERS_DISAGREE` you still get the address from `CF-Connecting-IP`. Often the reason is a Worker that calls your app directly. In a test, it is usually a missing header, because Cloudflare sends the address in `X-Forwarded-For` as well. You also still get the address when the function that failed with `TRUST_CHECK_ERROR` was a `view`.

### `SUSPICIOUS`

Someone sent something odd, but the address is still right, unless there is an `INTEGRITY` anomaly as well.

| Code                           | What happened                                                      |
| ------------------------------ | ------------------------------------------------------------------ |
| `DUPLICATE_HEADER`             | A header that should hold one address came with several.           |
| `UNEXPECTED_CLOUDFLARE_HEADER` | A header came that your `zone` settings don't produce. Check them. |

### `INFO`

Nothing is wrong, but the request doesn't come from a visitor, so `clientWith` returns nothing.

| Code                | What happened                                                       |
| ------------------- | ------------------------------------------------------------------- |
| `STARTED_AT_PROXY`  | The request is the proxy's own health check.                        |
| `CLOUDFLARE_WORKER` | Another Cloudflare customer's Worker sent the request to your zone. |

Cloudflare gives all such Workers the address `2a06:98c0:3600::103`.

## Stop reasons

A stop reason says why hopwalk couldn't follow the request to its end. [Troubleshooting](../guides/troubleshooting.md#i-get-no-address) tells you what to do about each one.

| Code               | What happened                                          |
| ------------------ | ------------------------------------------------------ |
| `NOT_TRUSTED`      | The address isn't the proxy's.                         |
| `REPORT_MISSING`   | The address isn't where `reads` says.                  |
| `REPORT_INVALID`   | What the proxy sent isn't one valid address.           |
| `STARTED_AT_PROXY` | The request is the proxy's own health check.           |
| `NO_CONNECTION`    | The connection has no address.                         |
| `AMBIGUOUS_PROXY`  | Two members of a `oneOf` are trusted at the same time. |
| `INTERNAL_ERROR`   | hopwalk couldn't read the request.                     |

## Warnings

A warning tells you about a mistake in your code or your settings. You get each one once (`UNEXPECTED_ERROR` once for each function), and [Troubleshooting](../guides/troubleshooting.md#i-see-a-warning) says how to fix it.

| Code                           | What it means                                                         |
| ------------------------------ | --------------------------------------------------------------------- |
| `ASSURANCE_UNREACHABLE`        | You ask for a `STRONG` address, but your settings can never give one. |
| `ADAPTER_REGISTERED_LATE`      | A request came that the adapter didn't see arrive.                    |
| `FRAMEWORK_TRUSTS_EVERY_PROXY` | Your framework's own `request.ip` is whatever the visitor writes.     |
| `UNEXPECTED_ERROR`             | A function you gave hopwalk failed, and the warning has its error.    |

## Configuration errors

hopwalk throws a `HopwalkConfigError` when your app starts with settings that can't work. Its message names the mistake, and its `code` is one of these.

In a list of addresses:

| Code                    | What is wrong                                                                   |
| ----------------------- | ------------------------------------------------------------------------------- |
| `INVALID_RANGE`         | A range can't be read, or doesn't begin at its first address, as `10.0.0.5/24`. |
| `RANGE_TOO_WIDE`        | The set has more public addresses than an IPv4 `/8` or an IPv6 `/16`.           |
| `EMPTY_RANGES`          | The list given to `ipRanges` is empty.                                          |
| `EXCLUSIVE_NOT_PRIVATE` | `exclusive` is used for public ranges, which others can have.                   |

In `trust`:

| Code                     | What is wrong                                                              |
| ------------------------ | -------------------------------------------------------------------------- |
| `INVALID_TRUST`          | `trust` is missing, or isn't [one of these](settings.md#what-trust-takes). |
| `EMPTY_TRUST`            | The list is empty. Often an environment variable isn't set.                |
| `TRUST_TWO_RANGE_SETS`   | There are two `ipRanges` in one list. Write `ipRanges([a, b])` instead.    |
| `CONNECTION_WITH_OTHERS` | `exclusiveConnection` is inside a list, but it has to stand alone.         |

In what a proxy reads, and the order of the proxies:

| Code                               | What is wrong                                                                       |
| ---------------------------------- | ----------------------------------------------------------------------------------- |
| `FIRST_PROXY_ONLY`                 | `exclusiveConnection`, `proxyProtocol` or `healthCheck` isn't on the first proxy.   |
| `FORWARDED_FOR_AS_SINGLE_HEADER`   | `X-Forwarded-For` is given as a `header`. Use `forwardedFor`.                       |
| `CONTRADICTORY_READS`              | Two options can't go together, as `forwardedFor` with `appendsForwardedFor: false`. |
| `POSITIONAL_READ_BEYOND`           | A proxy that reads `X-Forwarded-For` comes after the outermost one.                 |
| `HEADER_READ_BEFORE_POSITIONAL`    | A proxy with `header` comes before one that reads `X-Forwarded-For`.                |
| `INVALID_HEALTH_CHECK`             | The `userAgent` can never match.                                                    |
| `HEALTH_CHECK_WITH_PROXY_PROTOCOL` | `healthCheck` is used together with `proxyProtocol`.                                |

With `POSITIONAL_READ_BEYOND`, your list is probably in the wrong order, as in `[cloudflare, loadBalancer]`. The proxy nearest to your app comes first, so write `[loadBalancer, cloudflare]`. The outermost proxy is `cloudflare`, or the one with `edge`. `awsAlb` and every proxy with `forwardedFor` read `X-Forwarded-For`.

`HEADER_READ_BEFORE_POSITIONAL` is about the proxy with the `header`. If it adds an address to `X-Forwarded-For` as well, use `forwardedFor` for it. If it adds none, write `appendsForwardedFor: false` next to the `header`. `cloudflare` counts as a proxy that reads `X-Forwarded-For`, because hopwalk compares that header with Cloudflare's own.

Everywhere else:

| Code                     | What is wrong                                                         |
| ------------------------ | --------------------------------------------------------------------- |
| `ONE_OF_TOO_SMALL`       | A `oneOf` has fewer than two members.                                 |
| `ONE_OF_MEMBER_REQUIRED` | A member of a `oneOf` has its own `required`. Put it on the `oneOf`.  |
| `DUPLICATE_NAME`         | Two proxies, or two credentials of one proxy, have the same name.     |
| `INVALID_NAME`           | A name has a space or another character that isn't allowed.           |
| `INVALID_REASON`         | A reason is empty, or an address stands in its place.                 |
| `CODE_CONFLICT`          | Your own proxy uses a code that hopwalk or another proxy already has. |
| `INVALID_OPTION`         | Another option has the wrong type.                                    |

You also get `DUPLICATE_NAME` for a proxy named `connection`, because hopwalk uses that name itself. `INVALID_NAME` can also be about `workerZones`, when an entry isn't a host name.
