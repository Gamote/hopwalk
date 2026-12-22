---
"hopwalk": minor
"@hopwalk/adapter-aws-lambda": minor
"@hopwalk/adapter-express": minor
"@hopwalk/adapter-fastify": minor
"@hopwalk/adapter-node": minor
"@hopwalk/proxy-aws-alb": minor
"@hopwalk/proxy-cloudflare": minor
---

Your app no longer starts when a member of a `oneOf` can never be chosen, because all its addresses also belong to one or more other members that are trusted by their addresses alone. Every request that came through it was refused before, with `AMBIGUOUS_PROXY`, even if this member checks a secret as well. If you get the new error `ONE_OF_MEMBER_UNREACHABLE`, correct the ranges of the members that its message names. If they really connect from the same addresses, let each send a secret of its own, and check it with a `credential`. Ranges that overlap only in part still start, and so do members with the same ranges and a secret each.

It also no longer starts when two members of a `oneOf` use `exclusiveConnection`, with the same error. `exclusiveConnection` fits every Unix socket and every platform, so every request that came that way was refused. If the `oneOf` has a third member or `required: false`, requests over TCP got their address until now, and still your app no longer starts. Let one member stand for both. You can also tell a Unix socket from a platform, or two platforms from each other, with [a `trust` function](https://github.com/Gamote/hopwalk/blob/main/docs/guides/write-a-proxy.md#decide-who-to-trust-with-your-own-code) in each member. Two Unix sockets look the same to hopwalk, so if they need different settings, run an app for each.

A gap between two members, as in `[a, , b]`, now stops your app as well, with `INVALID_OPTION`. Before, every request that came to it got no address.
