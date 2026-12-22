---
"hopwalk": patch
---

`ASSURANCE_UNREACHABLE` now also comes when only some visitors can never have a `STRONG` address, such as those who come through a CDN with `required: false`. It names the proxy, once for each. Before, `clientWith` returned nothing for them without a word.
