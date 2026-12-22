---
"hopwalk": patch
"@hopwalk/adapter-express": patch
"@hopwalk/adapter-fastify": patch
---

The Fastify and Express adapters have two new functions for lists of addresses, and so has `createAdapter`. `hopwalkFastify.allowOnly(["198.51.100.0/24"])` lets only these addresses in, and asks for a `STRONG` one, whatever your settings say. If they can't give that, your app doesn't start. `hopwalkFastify.allowAllExcept(["203.0.113.0/24"])` keeps addresses out, and refuses requests without a visitor as well, so that nobody gets in by going around your proxy. A refused request ends with the status 403, and your log says why. The error has that status as `status` and as `statusCode`, so an error handler of your own that reads only one of them answers with a 403 too.

[Allow or block addresses](https://github.com/Gamote/hopwalk/blob/main/docs/guides/allow-or-block-addresses.md#let-only-some-addresses-in) shows both. A hook that you copied from there keeps working. If you wrote a block list yourself, make sure that it refuses a request without a visitor.
