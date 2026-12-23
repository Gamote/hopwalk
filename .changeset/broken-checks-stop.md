---
"hopwalk": minor
"@hopwalk/adapter-aws-lambda": minor
"@hopwalk/adapter-express": minor
"@hopwalk/adapter-fastify": minor
"@hopwalk/adapter-node": minor
"@hopwalk/proxy-aws-alb": minor
"@hopwalk/proxy-cloudflare": minor
---

Fixed a wrong address. You are affected if a proxy has `required: false` and a check that you wrote yourself, with `credential` or as a `trust` function. When that check threw an error or returned a promise, hopwalk went on as if the request hadn't come through the proxy. It did the same when a `trust` function returned something that isn't a check, such as `false`, or called something that its proxy may not use. For a request that did come through the proxy, you got the proxy's own address, sometimes as `STRONG`. Now there is no visitor for such a request. The result has `TRUST_CHECK_ERROR`, as before.

If your check throws when its header is missing, visitors who come directly get no address any more, unless the check is a `credential` in a list with ranges. Return `false` for them from a `credential`, and `undefined` from a `trust` function. The warning `UNEXPECTED_ERROR` tells you which check failed, and why.

When `trust` is a list with ranges and a `credential`, hopwalk now asks your check only about an address in the ranges. Every other request gets the answer that it would get with the ranges alone, also at a required proxy. So a broken check gives no `TRUST_CHECK_ERROR` and no warning there any more. If you write the input yourself and its headers can't be read, the reason there is `NOT_TRUSTED` or `NO_CONNECTION` and no longer `INTERNAL_ERROR`, unless something else has to read a header. With `required: false`, visitors who come directly then get their address.
