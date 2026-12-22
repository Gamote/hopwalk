# CloudFront

```sh
pnpm add @hopwalk/proxy-aws-alb @hopwalk/ranges-aws-cloudfront
```

CloudFront [adds the visitor's address](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/RequestAndResponseBehaviorCustomOrigin.html#RequestCustomIPAddresses) to `X-Forwarded-For`. Here it stands in front of a load balancer:

```ts
import { Assurance, Hopwalk, ipRanges, proxy } from "hopwalk";
import { awsAlb } from "@hopwalk/proxy-aws-alb";
import { awsCloudfrontRanges } from "@hopwalk/ranges-aws-cloudfront";

const loadBalancer = awsAlb({
  trust: ipRanges(["10.10.0.0/16"], {
    exclusive: "the security group lets only the load balancer in",
  }),
});
const cloudFront = proxy({
  name: "cloudfront",
  trust: awsCloudfrontRanges,
  reads: { forwardedFor: 1 },
  edge: true,
});
const hopwalk = new Hopwalk({
  proxies: [loadBalancer, cloudFront],
  minimumAssurance: Assurance.WEAK,
});
```

`awsCloudfrontRanges` has the addresses from which CloudFront connects to your server. AWS publishes them in [its list](https://docs.aws.amazon.com/vpc/latest/userguide/aws-ip-ranges.html) as `CLOUDFRONT_ORIGIN_FACING` and changes them several times a year, so [keep the list up to date](../guides/keep-a-list-up-to-date.md). All CloudFront customers share them, so the address is `WEAK`.

To make it `STRONG`, let CloudFront send a secret header and let the load balancer [refuse requests without it](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/restrict-access-to-load-balancer.html). Then add `treatAsStrong: "the load balancer requires our secret header"` to the CloudFront proxy.

CloudFront can also send a header called `CloudFront-Viewer-Address`. You don't need it, and it carries a port as well.

If your app has to know [whether a visitor used `https`](../guides/http-or-https.md), let CloudFront send [`CloudFront-Forwarded-Proto`](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/adding-cloudfront-headers.html), which you turn on in an origin request policy. Then write `reads: { forwardedFor: 1, protocol: "cloudfront-forwarded-proto" }`.
