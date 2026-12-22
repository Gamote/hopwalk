---
"hopwalk": patch
---

A result has a `visitor` now: whoever made the request, or `undefined` when a check failed or the address isn't strong enough. So a route needs only `const { visitor } = hopwalkFastify.resolve(request)`. How strong the address has to be is a setting, [`minimumAssurance`](https://github.com/Gamote/hopwalk/blob/main/docs/reference/settings.md#minimumassurance). It is `STRONG` when you leave it out, so write `minimumAssurance: Assurance.WEAK` behind a CDN or on a platform such as Lambda. `clientWith` gives the same answers as before.

`describeSettings()` has one more line at the end, which says how strong an address has to be for `visitor`.
