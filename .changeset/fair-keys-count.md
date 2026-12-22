---
"hopwalk": patch
---

`rateLimitKey()` on a result gives your rate limit the right key for every request, also for one without a visitor: `keyGenerator: (request) => hopwalkFastify.resolve(request).rateLimitKey()`. Someone who goes around one of your proxies then uses up only their own limit, and IPv6 addresses count by their network. It never throws: for a size that no network has, it uses the usual one and warns once with `RATE_LIMIT_SIZE_INVALID`. If you copied the `keyGenerator` from [Use the address](https://github.com/Gamote/hopwalk/blob/main/docs/guides/use-the-address.md#limit-requests), replace it with this line. The keys of IPv6 visitors and of requests without a visitor look different then, so their counters start again once.

`ipNetwork("203.0.113.7", { ipv4: 24, ipv6: 48 })` returns `203.0.113.0/24`, for a log that shouldn't hold whole addresses.
