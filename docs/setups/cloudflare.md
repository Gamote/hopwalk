# Cloudflare

```sh
pnpm add @hopwalk/proxy-cloudflare @hopwalk/ranges-cloudflare
```

```ts
import { Assurance, Hopwalk } from "hopwalk";
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";

const hopwalk = new Hopwalk({
  proxies: [cloudflare({ trust: cloudflareRanges })],
  minimumAssurance: Assurance.WEAK,
});
```

`cloudflareRanges` is [the list of addresses that Cloudflare publishes](https://www.cloudflare.com/ips/). Requests from a range that Cloudflare added later are refused, so [keep the list up to date](../guides/keep-a-list-up-to-date.md).

All Cloudflare customers share these addresses, and [a Worker of another customer can send your app any address](https://developers.cloudflare.com/fundamentals/reference/http-headers/#cf-connecting-ip-in-worker-subrequests). So the address is `WEAK`.

In any case, let your firewall accept traffic only from Cloudflare. [Its guide](https://developers.cloudflare.com/fundamentals/concepts/cloudflare-ip-addresses/) shows how.

A few settings of your zone change [the headers that Cloudflare sends](../reference/settings.md#cloudflare). If you changed Pseudo IPv4, the True-Client-IP header or "Remove visitor IP headers", declare that in the options too.

If one of your own Workers calls your app, add its zone (the domain it runs under) with `workerZones: ["example.com"]`. Cloudflare [marks every request that a Worker sends](https://developers.cloudflare.com/fundamentals/reference/http-headers/#cf-worker), and hopwalk returns no address when it doesn't know the zone.

## Make Cloudflare's address `STRONG`

An allow-list needs a `STRONG` address. To get one from Cloudflare, your server has to check that a request came through your own Cloudflare account:

1. Make a certificate for your zone or hostname and give it to Cloudflare, which calls this [Authenticated Origin Pulls](https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/). Don't use the global certificate, because all customers share it.
2. Set up your server, or the load balancer behind Cloudflare, to refuse every connection without that certificate. For AWS, Cloudflare has [a guide](https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/aws-alb-integration/).
3. Tell hopwalk about it with `treatAsStrong`:

```ts
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";

const cdn = cloudflare({
  trust: cloudflareRanges,
  treatAsStrong: "our server requires our own certificate",
});
```

Do the first two steps before the third. hopwalk can't check them, and takes your word for it.

## Cloudflare Tunnel

With a [tunnel](https://developers.cloudflare.com/tunnel/), Cloudflare never connects to your app. A program called `cloudflared` does that from your side, so you trust its address and don't need Cloudflare's list:

```sh
pnpm add @hopwalk/proxy-cloudflare
```

```ts
import { Hopwalk, ipRanges, specialRanges } from "hopwalk";
import { cloudflare } from "@hopwalk/proxy-cloudflare";

const hopwalk = new Hopwalk({
  proxies: [
    cloudflare({
      trust: ipRanges(specialRanges.loopback, {
        exclusive: "only cloudflared connects to the app",
      }),
    }),
  ],
});
```

These settings are for a `cloudflared` on the same machine as your app. The address is `STRONG`, since only your own tunnel ends there, and Cloudflare [authenticates its traffic with the tunnel's credentials](https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/). For that to hold, let the app listen on `127.0.0.1`, and let no other program on the machine pass on requests from outside.

If `cloudflared` runs in a container or on another machine, trust [the address it connects from](README.md#find-the-addresses-of-your-proxy) instead. Keep `exclusive` only if nothing else can connect from there. Leave it out as well if the tunnel has [a route to your private network](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/private-net/cloudflared/connect-cidr/) that includes the app, because the people who use this route can write the header themselves.

## Cloudflare in front of a load balancer

```sh
pnpm add @hopwalk/proxy-aws-alb @hopwalk/proxy-cloudflare @hopwalk/ranges-cloudflare
```

```ts
import { Assurance, Hopwalk, ipRanges } from "hopwalk";
import { awsAlb } from "@hopwalk/proxy-aws-alb";
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";

const loadBalancer = awsAlb({
  trust: ipRanges(["10.10.0.0/16"], {
    exclusive: "the security group lets only the load balancer in",
  }),
});
const hopwalk = new Hopwalk({
  proxies: [loadBalancer, cloudflare({ trust: cloudflareRanges })],
  minimumAssurance: Assurance.WEAK,
});
```

The address is `WEAK`, as with Cloudflare alone. It becomes `STRONG` once the load balancer requires your certificate and you add [`treatAsStrong`](#make-cloudflares-address-strong) to `cloudflare`. The load balancer needs its `exclusive` for that too, because the weakest proxy decides.

## Cloudflare for some hostnames only

Normally every request must come through every proxy you list. If some hostnames skip Cloudflare, say which ones:

```ts
import { Assurance, Hopwalk } from "hopwalk";
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";

const directHosts = new Set(["direct.example.com"]);
const hostname = (host: string | null) => (host ?? "").toLowerCase().replace(/:\d+$/, "");

const hopwalk = new Hopwalk({
  proxies: [
    cloudflare({
      trust: cloudflareRanges,
      required: (input) => !directHosts.has(hostname(input.headers.get("host"))),
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

List the hostnames that skip Cloudflare rather than the ones that use it. Visitors can write any hostname, and this way an unknown one is refused. It is safe as long as `direct.example.com` reaches only routes that are meant to be reached directly.

If visitors may skip Cloudflare everywhere, write `required: false` instead. Keep the ranges up to date with extra care then, because [a missing one gives you a wrong address](../reference/settings.md#options-of-every-proxy) instead of none.
