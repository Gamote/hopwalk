---
"hopwalk": patch
---

`replaceableRanges(cloudflareRanges)` makes a set whose list your app can replace while it runs, with `ranges.replace(newList)`. So a new range of your CDN counts without a new version of the package and without a restart. hopwalk checks the new list first, and keeps the old one when the download was broken, was another vendor's or had lost more than a quarter of the addresses. [Keep a CDN's list up to date](https://github.com/Gamote/hopwalk/blob/main/docs/guides/choose-your-setup.md#keep-a-cdns-list-up-to-date) has the code for Cloudflare, CloudFront and Fastly.
