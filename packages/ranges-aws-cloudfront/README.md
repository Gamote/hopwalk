# @hopwalk/ranges-aws-cloudfront

This package holds the address ranges from which AWS CloudFront connects to your server, IPv4 and IPv6, as a list you can import. They are the ones that [AWS's own list](https://docs.aws.amazon.com/vpc/latest/userguide/aws-ip-ranges.html) calls `CLOUDFRONT_ORIGIN_FACING`. The package goes with [hopwalk](https://github.com/Gamote/hopwalk#readme), but doesn't need it.

```sh
pnpm add @hopwalk/ranges-aws-cloudfront
```

```ts
import { awsCloudfrontRanges, awsCloudfrontRangesAsOf } from "@hopwalk/ranges-aws-cloudfront";

console.log(`CloudFront's ranges on ${awsCloudfrontRangesAsOf}:`);
for (const range of awsCloudfrontRanges) console.log(range);
```

AWS changes its list several times a year, so keep this package up to date, or let your app [fetch the list while it runs](https://github.com/Gamote/hopwalk/blob/main/docs/guides/keep-a-list-up-to-date.md). hopwalk treats a request from a range that is missing here as one that didn't come through CloudFront.

[The page on CloudFront](https://github.com/Gamote/hopwalk/blob/main/docs/setups/cloudfront.md) shows how to use the list with hopwalk.
