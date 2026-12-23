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

If your check throws when its header is missing, visitors who come directly get no address any more. Return `false` for them from a `credential`, and `undefined` from a `trust` function. The warning `UNEXPECTED_ERROR` tells you which check failed, and why.
