---
"hopwalk": patch
---

A member of a `oneOf` can now be a list of proxies, for an app that is reached on two ways: `members: [[loadBalancer, cloudflare], gateway]`. Every proxy of the list is required, so a request that goes around Cloudflare is refused, which `cloudflare` with `required: false` behind both ways doesn't notice. See [Two ways to your app](https://github.com/Gamote/hopwalk/blob/main/docs/guides/choose-your-setup.md#two-ways-to-your-app).
