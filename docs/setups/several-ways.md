# Several ways to your app

## Cloudflare or Fastly

```sh
pnpm add @hopwalk/proxy-cloudflare @hopwalk/ranges-cloudflare @hopwalk/ranges-fastly
```

When some requests come through one CDN and the rest through the other, put both in a `oneOf`:

```ts
import { Assurance, Hopwalk, oneOf, proxy } from "hopwalk";
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";
import { fastlyRanges } from "@hopwalk/ranges-fastly";

const fastly = proxy({
  name: "fastly",
  trust: fastlyRanges,
  reads: { header: "fastly-client-ip" },
  edge: true,
});
const hopwalk = new Hopwalk({
  proxies: [
    oneOf({
      name: "cdn",
      members: [cloudflare({ trust: cloudflareRanges }), fastly],
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

The address is `WEAK`, as with each of the two alone. [Fastly](fastly.md) needs its VCL here as well.

## Two ways to your app

```sh
pnpm add @hopwalk/proxy-aws-alb @hopwalk/proxy-cloudflare @hopwalk/ranges-cloudflare
```

When requests can reach your app in two ways, each with proxies of its own, give `oneOf` a list for each way that has more than one proxy. Here visitors come through Cloudflare and a load balancer, and your colleagues through a gateway in your own network:

```ts
import { Assurance, Hopwalk, ipRanges, oneOf, proxy } from "hopwalk";
import { awsAlb } from "@hopwalk/proxy-aws-alb";
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";

const loadBalancer = awsAlb({ trust: ["10.10.0.0/16"] });
const gateway = proxy({
  name: "gateway",
  trust: ipRanges(["10.50.0.0/16"], { exclusive: "only the gateway is in this subnet" }),
  reads: { forwardedFor: 1 },
});
const hopwalk = new Hopwalk({
  proxies: [
    oneOf({
      name: "way-in",
      members: [[loadBalancer, cloudflare({ trust: cloudflareRanges })], gateway],
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

You write a list like `proxies` itself, with the proxy nearest to your app first. hopwalk sees which way a request took by the proxy that connects to your app, and from there on every proxy in that list is required, unless you mark one as `required: false`. So someone who goes around Cloudflare, straight to the load balancer, is refused. If you put `cloudflare` behind both with `required: false` instead, nobody would notice them.

The address of a visitor is `WEAK` here, as with Cloudflare alone, and that of a colleague is `STRONG`, unless they send an `X-Forwarded-For` of their own with a public address in it.

If Cloudflare stands on both ways, put `cloudflare` in both lists and give one of them a `name` of its own.

The two ways have to begin at different addresses. If the load balancer and the gateway connect from the same ones, your app can listen on two ports, one for each way, with a `Hopwalk` of its own for each. Your firewall then has to keep the two apart. Proxies that can add a header to a request, such as [nginx](nginx.md), may instead each send a secret of their own, which you check with [`secretHeader`](../reference/settings.md#secretheader). An AWS load balancer has [no setting for that](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/header-modification.html).
