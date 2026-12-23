---
"hopwalk": minor
"@hopwalk/proxy-aws-alb": minor
---

hopwalk reads the standard [`Forwarded`](https://github.com/Gamote/hopwalk/blob/main/docs/reference/settings.md#the-standard-forwarded-header) header. With `reads: { forwarded: 1 }`, the visitor's address and the `protocol` come from the entry that your proxy added, whatever the visitor wrote before it. HAProxy, OpenShift's router and Clever Cloud can write this header. In your own `read`, it is `at.forwarded(1)`.

A proxy that you read from another header needs `appendsForwarded: false` when one further out uses `forwarded`. `awsAlb` has it built in.

What you may notice:

- `PROXY_NOT_IN_SETTINGS` now also comes when only `Forwarded` shows that a proxy is missing from your settings. The address is then `WEAK`, as it is with `X-Forwarded-For`.
- `explain()` lists `Forwarded` among the headers that no setting reads.
- On AWS Lambda, a request from a private address that has `Forwarded` in two spellings gets no visitor, as with `X-Forwarded-For`.
