# @hopwalk/ranges-cloudflare

This package holds [the address ranges that Cloudflare publishes](https://www.cloudflare.com/ips/), IPv4 and IPv6, as a list you can import. It goes with [hopwalk](https://github.com/Gamote/hopwalk#readme) and its Cloudflare proxy, but needs neither of them.

```sh
pnpm add @hopwalk/ranges-cloudflare
```

```ts
import { cloudflareRanges, cloudflareRangesAsOf } from "@hopwalk/ranges-cloudflare";

console.log(`Cloudflare's ranges on ${cloudflareRangesAsOf}:`);
for (const range of cloudflareRanges) console.log(range);
```

Cloudflare changes its list now and then, so keep this package up to date, or let your app [fetch the list while it runs](https://github.com/Gamote/hopwalk/blob/main/docs/guides/choose-your-setup.md#keep-a-cdns-list-up-to-date). hopwalk treats a request from a range that is missing here as one that didn't come through Cloudflare.

[Choose your setup](https://github.com/Gamote/hopwalk/blob/main/docs/guides/choose-your-setup.md#cloudflare) shows how to use the list with hopwalk.
