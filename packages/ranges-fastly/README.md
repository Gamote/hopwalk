# @hopwalk/ranges-fastly

This package holds [the address ranges that Fastly publishes](https://api.fastly.com/public-ip-list), IPv4 and IPv6, as a list you can import. It goes with [hopwalk](https://github.com/Gamote/hopwalk#readme), but doesn't need it.

```sh
pnpm add @hopwalk/ranges-fastly
```

```ts
import { fastlyRanges, fastlyRangesAsOf } from "@hopwalk/ranges-fastly";

console.log(`Fastly's ranges on ${fastlyRangesAsOf}:`);
for (const range of fastlyRanges) console.log(range);
```

Fastly can change its list, so keep this package up to date, or let your app [fetch the list while it runs](https://github.com/Gamote/hopwalk/blob/main/docs/guides/choose-your-setup.md#keep-a-cdns-list-up-to-date). hopwalk treats a request from a range that is missing here as one that didn't come through Fastly.

[Choose your setup](https://github.com/Gamote/hopwalk/blob/main/docs/guides/choose-your-setup.md#fastly) shows how to use the list with hopwalk.
