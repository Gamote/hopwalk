---
"hopwalk": patch
---

When you write the input yourself, an empty `address` of the connection now means that there is none. Until now you got no address and the reason `INTERNAL_ERROR`. Some requests that had no visitor have one now, because a proxy names it that you trust by a secret or by a check of your own, or on a platform by `exclusiveConnection`. In every other case there is still nobody. The reason is `NO_CONNECTION`, or `REPORT_MISSING` when such a proxy names no address. The same goes for an event with an empty `sourceIp` in `awsLambdaInput`.
