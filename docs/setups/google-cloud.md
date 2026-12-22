# Google Cloud load balancer

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "google-cloud",
      trust: ["35.191.0.0/16", "130.211.0.0/22", "2600:2d00:1:1::/64"],
      reads: { forwardedFor: 2, protocol: "x-forwarded-proto" },
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

Google [adds two addresses](https://docs.cloud.google.com/load-balancing/docs/https#x-forwarded-for_header), the visitor's and then the load balancer's own, and `forwardedFor: 2` reads the first of the two.

These settings are for a global load balancer, which connects from [these ranges](https://docs.cloud.google.com/load-balancing/docs/firewall-rules). The last one is for an app that it reaches over IPv6. Every Google Cloud customer shares them, so the address is `WEAK`. Let your firewall admit only these ranges and those of [Google's health checks](#health-checks).

To make the address `STRONG`, let the load balancer send a secret, as in the example for [an app outside Google Cloud](#an-app-outside-google-cloud). If you keep the ranges beside it, as in `trust: [ipRanges([...]), credential(...)]`, a request needs both.

## A regional or an internal load balancer

A regional load balancer connects from [the proxy-only subnet](https://docs.cloud.google.com/load-balancing/docs/proxy-only-subnets) that you created in your own network:

```ts
import { Hopwalk, ipRanges, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "google-cloud",
      // an example: put the range of your proxy-only subnet here, and its IPv6 range if it has one
      trust: ipRanges(["10.129.0.0/23"], {
        exclusive: "Google keeps the proxy-only subnet for its load balancers",
      }),
      reads: { forwardedFor: 2, protocol: "x-forwarded-proto" },
      edge: true,
    }),
  ],
});
```

Only Google's own proxies can have an address in this subnet, so the address is `STRONG`. A [cross-region load balancer](https://docs.cloud.google.com/load-balancing/docs/l7-internal#proxy-only_subnet) has such a subnet in each of its regions, so list them all.

An internal load balancer needs one change. Its visitors come from your own network and have private addresses, so write [`edge: { allowPrivate: true }`](../reference/settings.md#edge). If one of them sends an `X-Forwarded-For` of their own, it looks as if [a proxy were missing from your settings](../how-it-works.md#a-proxy-missing-from-your-settings), and the address is only `WEAK`.

[Other Google products](https://docs.cloud.google.com/load-balancing/docs/proxy-only-subnets#envoy-lb) use the same subnet in that network and region, such as a proxy Network Load Balancer. It works on TCP and passes on the `X-Forwarded-For` that a visitor wrote. So let none of them connect to your app, or a visitor can make up a `STRONG` address.

If a proxy of your own stands in front of an internal load balancer, the load balancer [removes the `X-Forwarded-For`](https://docs.cloud.google.com/load-balancing/docs/l7-internal#x-forwarded-for_header_handling) that your proxy sent. You then get your proxy's address as the visitor's. So let your proxy write the visitor's address to another header, such as `X-Original-Client-IP`, and add the proxy to `proxies` after the load balancer, with `reads: { header: "x-original-client-ip" }`. Move `edge` there too, since your proxy is now the outermost one.

hopwalk accepts `exclusive` only for private ranges. If your subnet has another one, such as `240.1.0.0/23`, write it as a plain list, `trust: ["240.1.0.0/23"]`, and give the same reason to [`treatAsStrong`](../reference/settings.md#options-of-every-proxy).

## An app outside Google Cloud

A load balancer can reach an app somewhere else through an [internet network endpoint group](https://docs.cloud.google.com/load-balancing/docs/negs/internet-neg-concepts). Google suggests [a secret](https://docs.cloud.google.com/load-balancing/docs/negs/internet-neg-concepts#authenticate-requests) for this, which the load balancer sends in a custom header:

```ts
import { createHash, timingSafeEqual } from "node:crypto";
import { credential, Hopwalk, proxy } from "hopwalk";

const secret = process.env.GOOGLE_SECRET;
if (!secret) throw new Error("GOOGLE_SECRET is missing");

const hash = (text: string) => createHash("sha256").update(text).digest();
const expected = hash(secret);

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "google-cloud",
      trust: credential("google-secret", (input) =>
        timingSafeEqual(hash(input.headers.get("x-origin-secret") ?? ""), expected),
      ),
      reads: { forwardedFor: 2, protocol: "x-forwarded-proto" },
      edge: true,
    }),
  ],
});
```

The address is `STRONG`. A visitor can't send the header themselves, because the load balancer overwrites it, [a global one](https://docs.cloud.google.com/load-balancing/docs/https/custom-headers-global#variables) always and a regional one unless you turn off [`replace`](https://docs.cloud.google.com/compute/docs/reference/rest/v1/regionUrlMaps). `openssl rand -hex 32` makes such a secret, and your app gets it as an environment variable. [Check a secret](../guides/write-a-proxy.md#check-a-secret) explains the comparison.

Whoever learns the secret can make up any address. So let the load balancer connect to your app [over `https`](https://docs.cloud.google.com/load-balancing/docs/negs/internet-neg-concepts#backend-service), and [keep the secret out of your log](nginx.md#send-a-secret).

Without a secret, trust the addresses that the load balancer connects from, and the address is `WEAK`. A global one uses the ranges [in Google's DNS record](https://docs.cloud.google.com/load-balancing/docs/firewall-rules) `_cloud-eoips.googleusercontent.com`, and a regional one the addresses that you reserved for your Cloud NAT gateway.

## Health checks

Google [checks an app in Google Cloud](https://docs.cloud.google.com/load-balancing/docs/firewall-rules) from `35.191.0.0/16` and over IPv6 from `2600:2d00:1:b029::/64`, also when the load balancer is a regional or an internal one. If your firewall keeps these checks out, Google [takes your app for broken](https://docs.cloud.google.com/load-balancing/docs/health-check-concepts#importance_of_firewall_rules). The second range doesn't belong in `trust`, because no visitor comes from there. [Leave the route of the checks out](../guides/README.md#health-checks) wherever your app asks for the address.
