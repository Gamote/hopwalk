---
"hopwalk": minor
"@hopwalk/adapter-aws-lambda": minor
"@hopwalk/adapter-express": minor
"@hopwalk/adapter-fastify": minor
"@hopwalk/adapter-node": minor
"@hopwalk/proxy-aws-alb": minor
"@hopwalk/proxy-cloudflare": minor
---

Your app no longer starts when a member of a `oneOf` can never be chosen, because all its addresses also belong to another member. Every request from those addresses was refused before, with `AMBIGUOUS_PROXY`. If you get the new error `ONE_OF_MEMBER_UNREACHABLE`, correct the ranges that its message names. If both proxies really connect from the same addresses, let each send a secret of its own, and check it with a `credential`. Ranges that overlap only in part still start.

A gap between two members, as in `[a, , b]`, now stops your app as well, with `INVALID_OPTION`. Before, every request that came to it got no address.
