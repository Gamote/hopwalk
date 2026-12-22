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

To make it `STRONG`, let CloudFront send a secret header and let the load balancer [refuse requests without it](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/restrict-access-to-load-balancer.html). Then add `treatAsStrong: "the load balancer requires our secret header"` to the CloudFront proxy. hopwalk can also check the secret itself, as in [the last example](#straight-to-your-app) on this page, and you leave `treatAsStrong` out. Instead of a secret, CloudFront can [show a client certificate of your own](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/origin-mtls-authentication.html). If the load balancer requires it from every connection, say that in `treatAsStrong`.

CloudFront can also send a header called `CloudFront-Viewer-Address`. You don't need it, and it carries a port as well.

If your app has to know [whether a visitor used `https`](../guides/http-or-https.md), let CloudFront send [`CloudFront-Forwarded-Proto`](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/adding-cloudfront-headers.html), which you turn on in an origin request policy. Then write `reads: { forwardedFor: 1, protocol: "cloudfront-forwarded-proto" }`. Don't read `X-Forwarded-Proto` for this. CloudFront [removes it](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/RequestAndResponseBehaviorCustomOrigin.html#request-custom-headers-behavior), so the load balancer's own one says how CloudFront connected to the load balancer.

## Straight to your app

Without a load balancer, CloudFront is the only proxy, and you don't need `@hopwalk/proxy-aws-alb`:

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { awsCloudfrontRanges } from "@hopwalk/ranges-aws-cloudfront";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "cloudfront",
      trust: awsCloudfrontRanges,
      reads: { forwardedFor: 1, protocol: "cloudfront-forwarded-proto" },
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

Turn on `CloudFront-Forwarded-Proto` for this as well, or leave `protocol` out. The address is `WEAK` again. If your app runs on AWS, let its security group accept only [CloudFront's prefix lists](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/LocationsOfEdgeServers.html#managed-prefix-list), one for IPv4 and one for IPv6, which AWS keeps current.

For a `STRONG` address, let CloudFront send a secret in [a custom header](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/add-origin-custom-headers.html), and check it in your app:

```ts
import { createHash, timingSafeEqual } from "node:crypto";
import { credential, Hopwalk, ipRanges, proxy } from "hopwalk";
import { awsCloudfrontRanges } from "@hopwalk/ranges-aws-cloudfront";

const secret = process.env.CLOUDFRONT_SECRET;
if (!secret) throw new Error("CLOUDFRONT_SECRET is missing");

const hash = (text: string) => createHash("sha256").update(text).digest();
const expected = hash(secret);

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "cloudfront",
      trust: [
        ipRanges(awsCloudfrontRanges),
        credential("cloudfront-secret", (input) =>
          timingSafeEqual(hash(input.headers.get("x-origin-secret") ?? ""), expected),
        ),
      ],
      reads: { forwardedFor: 1, protocol: "cloudfront-forwarded-proto" },
      edge: true,
    }),
  ],
});
```

A visitor can't send the header themselves, because CloudFront overwrites it. `openssl rand -hex 32` makes such a secret, and your app gets it as an environment variable. [Check a secret](../guides/write-a-proxy.md#check-a-secret) explains the comparison.

The secret alone is enough for `STRONG`. With the list as well, hopwalk refuses requests from a range that your copy of the list doesn't have yet. If you don't want to keep the list up to date, leave `ipRanges(awsCloudfrontRanges)` out.

Without the list, whoever learns the secret can make up any address. With it they have to come through CloudFront, but anybody can open a distribution there. So let CloudFront connect to your app [over `https`](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/restrict-access-to-load-balancer.html#restrict-alb-improve-security), and [keep the secret out of your log](nginx.md#send-a-secret).
