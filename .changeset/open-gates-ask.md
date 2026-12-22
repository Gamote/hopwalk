---
"hopwalk": patch
---

`ASSURANCE_UNREACHABLE` now also comes when only some visitors can never have a `STRONG` address, such as those who come through a CDN with `required: false`. It names the proxy, once for each. It also comes when a `trust` function of your own made a visitor's address `WEAK` where you ask for `STRONG`. Before, `clientWith` returned nothing in both cases without a word.
