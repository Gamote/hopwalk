# Google Cloud load balancer

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "google-cloud",
      trust: ["35.191.0.0/16", "130.211.0.0/22"],
      reads: { forwardedFor: 2 },
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

Google [adds two addresses](https://cloud.google.com/load-balancing/docs/https#x-forwarded-for_header), the visitor's and then the load balancer's own, and `forwardedFor: 2` reads the first of the two.

The ranges above are those of a global load balancer. A regional one connects from [the proxy-only subnet](https://cloud.google.com/load-balancing/docs/https#firewall-rules) that you created, so put that range in `trust` instead. If a global one reaches your app over IPv6, add [the IPv6 range](https://cloud.google.com/load-balancing/docs/https#firewall-rules) as well.

Every Google Cloud customer shares the global ranges, so the address is `WEAK`. Your firewall should let in only the ranges that you trust here.

If your app runs outside Google Cloud and the load balancer reaches it through an [internet network endpoint group](https://docs.cloud.google.com/load-balancing/docs/negs/internet-neg-concepts), the requests come from other addresses. For a global load balancer, trust the ranges [in Google's DNS record](https://docs.cloud.google.com/load-balancing/docs/firewall-rules) `_cloud-eoips.googleusercontent.com`. For a regional one, trust the addresses that you reserved for your Cloud NAT gateway.
