# Another proxy

These load balancers, hosts and CDNs have no page of their own, but their documentation says what they send:

- [A load balancer in your own network](#a-load-balancer-in-your-own-network): Alibaba Cloud, Azure Application Gateway, DigitalOcean, Oracle Cloud
- [A host that runs your app](#a-host-that-runs-your-app): Azure Container Apps, DigitalOcean App Platform, Fly.io, Heroku, Northflank, Railway
- [A CDN](#a-cdn): Akamai, Bunny, Imperva
- [A tunnel](#a-tunnel): ngrok

For any other, look up two things in its documentation.

The first is which addresses it connects from, because they go in `trust`. If other customers share them, the result is `WEAK`. If its documentation doesn't name any, [log the address](README.md#find-the-addresses-of-your-proxy) that requests come from.

The second is how it passes on the visitor's address, which tells you what to write in `reads`:

- `{ forwardedFor: 1 }` when it adds the address to the end of `X-Forwarded-For`, or `2` when it adds two
- `{ header: "x-real-ip" }` when it writes the address to a separate header

If it writes a port after the address, as in `203.0.113.7:4711`, add `allowPort: true` to the proxy. If it is the outermost one, facing the internet, add [`edge: true`](../reference/settings.md#edge), so that hopwalk refuses private addresses from it.

A header is safe only if the proxy overwrites it on every request. A proxy that adds to `X-Forwarded-For` is best read with `forwardedFor`, even when it also sends a header like `X-Real-IP`.

If your app has to know [whether a visitor used `https`](../guides/http-or-https.md), look for a header with `http` or `https` as well, and add it to `reads` as `protocol`. Do that only when the documentation says that the proxy overwrites it, because some hosts keep what the visitor sent. In the tables on this page, `protocol` stands only where the host says so. Without it, `request.protocol` is `http` for everyone, and a redirect to `https` in your app would never end, so leave such a redirect out.

If visitors can also reach the same port of your app through a TCP listener, a TCP port or a TCP tunnel of your host, nobody writes the header there, and hopwalk believes what the visitor wrote. Give such a connection a port of its own.

Some CDNs shorten the address, and hopwalk can't tell. CDN77 [replaces the last number with a zero](https://client.cdn77.com/support/knowledgebase/caching-and-http-headers/headers-added-by-cdn77), so everyone from `203.0.113.0` to `203.0.113.255` counts as one visitor.

If none of this fits, [write a proxy](../guides/write-a-proxy.md) with your own code.

## Send a made-up address

The settings on this page follow what each host writes in its documentation. They haven't been tried on the hosts themselves, so send your app one request with made-up addresses when it runs there:

```sh
curl -H "X-Forwarded-For: 192.0.2.1" -H "X-Forwarded-For: 192.0.2.2" https://your-app.example.com/
```

hopwalk has to give your own address. The header is there twice because no host on this page says to which of the two it adds the address, and hopwalk reads the last one. If your settings read another header, such as `X-Real-IP`, send that one instead, and with `forwarded` send `Forwarded: for=192.0.2.1`. When you get a made-up address, visitors can choose theirs, so don't rely on it before your host has told you how to read the real one.

## A load balancer in your own network

It connects from a subnet that you chose, so that range goes in `trust`. If your firewall lets nothing but the load balancer reach the app, say so with `exclusive`, and the address is `STRONG`:

```ts
import { Hopwalk, ipRanges, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "load-balancer",
      // an example: put the range of your load balancer here
      trust: ipRanges(["10.0.1.0/24"], {
        exclusive: "the firewall lets only the load balancer reach the app",
      }),
      reads: { forwardedFor: 1 },
      edge: true,
    }),
  ],
});
```

| Load balancer                                                                                                          | `reads`               | Its range                          |
| ---------------------------------------------------------------------------------------------------------------------- | --------------------- | ---------------------------------- |
| [Alibaba Cloud ALB](https://www.alibabacloud.com/help/en/slb/application-load-balancer/http-headers)                   | `{ forwardedFor: 1 }` | the subnets (vSwitches) of the ALB |
| [Azure Application Gateway](https://learn.microsoft.com/en-us/azure/application-gateway/how-application-gateway-works) | `{ forwardedFor: 1 }` | its own subnet                     |
| [DigitalOcean](https://docs.digitalocean.com/products/networking/load-balancers/details/features/)                     | `{ forwardedFor: 1 }` | your VPC network                   |
| [Oracle Cloud](https://docs.oracle.com/en-us/iaas/Content/Balance/Reference/httpheaders.htm)                           | `{ forwardedFor: 1 }` | its own subnet                     |

If you can't promise what `exclusive` says, write the range as a plain list and add `minimumAssurance: Assurance.WEAK`, as in the example [for a host](#a-host-that-runs-your-app).

On Alibaba Cloud, leave `X-Forwarded-For` in the listener on "Add". When it is turned off, the load balancer [passes on what the visitor wrote](https://www.alibabacloud.com/help/en/slb/application-load-balancer/developer-reference/api-alb-2020-06-16-createlistener). An older load balancer that hasn't been upgraded connects [from `100.64.0.0/10`](https://www.alibabacloud.com/help/en/slb/application-load-balancer/alb-health-check). Alibaba doesn't say who else has an address there, so trust that range only as a plain list.

Azure Application Gateway writes a port after the address, so add `allowPort: true` to the proxy. [Nothing else can be in its subnet](https://learn.microsoft.com/en-us/azure/application-gateway/application-gateway-faq#is-application-gateway-always-deployed-in-a-virtual-network). Don't add a [rewrite rule](https://learn.microsoft.com/en-us/azure/application-gateway/rewrite-http-headers-url) that sets `X-Forwarded-For` to `{http_req_X-Forwarded-For}`, because that is what the visitor wrote. If your gateway also takes visitors over IPv6, send it such a request too. Microsoft doesn't say how it writes an IPv6 address with a port, and hopwalk needs the brackets, as in `[2001:db8::7]:4711`.

DigitalOcean's load balancer has [an address that can change at any time](https://docs.digitalocean.com/products/networking/load-balancers/details/features/#backend-droplet-connections), so don't write it into your firewall. There you can [choose the load balancer itself](https://docs.digitalocean.com/products/networking/firewalls/how-to/configure-rules/) as the source. Its network load balancers [keep the visitor's address](https://docs.digitalocean.com/products/networking/load-balancers/details/features/) on the connection and write no header, so behind one of them you need [no proxy](README.md#no-proxy).

## A host that runs your app

Most of these hosts don't publish the addresses that they connect from. Log the address that a few requests come from, and trust the whole [private range](../reference/settings.md#specialranges) that it belongs to, because the single address can change:

```ts
import { Assurance, Hopwalk, proxy, specialRanges } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "heroku",
      trust: specialRanges.privateIpv4, // only if the address that you logged is in it
      reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

| Host                                                                                                                                         | `reads`                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| [Azure Container Apps](https://learn.microsoft.com/en-us/azure/container-apps/ingress-overview#http-headers)                                 | `{ forwardedFor: 1, protocol: "x-forwarded-proto" }`     |
| [DigitalOcean App Platform](https://docs.digitalocean.com/support/where-can-i-find-the-client-ip-address-of-a-request-connecting-to-my-app/) | `{ header: "do-connecting-ip" }`                         |
| [Fly.io](https://docs.fly.io/networking/request-headers)                                                                                     | `{ forwardedFor: 2 }`                                    |
| [Heroku](https://devcenter.heroku.com/articles/http-routing#heroku-headers)                                                                  | `{ forwardedFor: 1, protocol: "x-forwarded-proto" }`     |
| [Northflank](https://northflank.com/docs/v1/application/network/networking-on-northflank)                                                    | `{ forwardedFor: 1 }`                                    |
| [Railway](https://docs.railway.com/networking/public-networking/specs-and-limits)                                                            | `{ header: "x-real-ip", protocol: "x-forwarded-proto" }` |

The address is `WEAK`, because no host says who else can connect from there. On several of them your other services can reach the app over a private network and write the header themselves.

DigitalOcean doesn't say whether App Platform replaces a `do-connecting-ip` that the visitor sent, so [try that](#send-a-made-up-address) before you rely on the address.

On Fly.io, let the app listen on [`0.0.0.0`](https://docs.fly.io/networking/app-services) and not on `::`. Fly's staff write in their forum that [its proxy connects only over IPv4, and your other machines only over IPv6](https://community.fly.io/t/security-guidance-verifying-fly-proxy-socket-peers-and-forwarded-headers/28891). That is no promise, but if you rely on it, you can write it down as `exclusive`, as in `ipRanges(specialRanges.privateIpv4, { exclusive: "only Fly's proxy connects over IPv4" })`, and the address is `STRONG`.

Heroku [overwrites `X-Forwarded-Proto`](https://help.heroku.com/J2R1S4T8/can-heroku-force-an-application-to-use-ssl-tls), and on Railway it always says `https`.

Northflank's own CDN [is Fastly](https://northflank.com/docs/v1/application/domains/use-a-cdn). Leave it off if you need the visitor's address, because with it on you get an address of Fastly. The settings on [the page for Fastly](fastly.md) don't help here. They need VCL of your own, and Northflank describes no way to add any. Without that VCL, visitors can [send a `Fastly-Client-IP` of their own](https://www.fastly.com/documentation/reference/http/http-headers/Fastly-Client-IP/) and choose their address.

Railway's staff say that its edge [overwrites `X-Real-IP` on every request](https://station.railway.com/questions/need-authoritative-client-ip-proxy-tru-090eac86), as it works today and not as a promise. A request over [the private network](https://docs.railway.com/networking/private-networking/how-it-works) skips the edge, also when the app listens on `0.0.0.0`, because that network uses IPv4 too. If Cloudflare stands in front of Railway, don't add it to `proxies`. The edge already takes the visitor's address from Cloudflare, though the staff confirm that only for requests that Cloudflare sends over IPv4, so compare the result with an address you know.

## A CDN

All customers of a CDN share its addresses, so a list of them makes the address only `WEAK`. With a secret that the CDN sends to your app, it is `STRONG`:

```ts
import { Hopwalk, proxy, secretHeader } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "bunny",
      trust: secretHeader("x-origin-secret", process.env.BUNNY_SECRET),
      reads: { header: "x-real-ip" },
      edge: true,
    }),
  ],
});
```

| CDN                                                                                                           | `reads`                        | What sends the secret                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [Akamai](https://techdocs.akamai.com/property-mgr/docs/origin-server)                                         | `{ header: "true-client-ip" }` | [Modify Outgoing Request Header](https://techdocs.akamai.com/property-mgr/docs/modify-outgoing-req-header)                                 |
| [Bunny](https://bunny.net/docs/cdn/request-headers-to-origin)                                                 | `{ header: "x-real-ip" }`      | [an edge rule](https://bunny.net/docs/cdn/edge-rules) with "Set Request Header"                                                            |
| [Imperva](https://docs-cybersec.thalesgroup.com/bundle/cloud-application-security/page/more/ipv6-support.htm) | `{ forwardedFor: 1 }`          | [a rule](https://docs-cybersec.thalesgroup.com/bundle/cloud-application-security/page/rules/create-rule.htm) with "Rewrite Request Header" |

[Check a secret](../guides/write-a-proxy.md#check-a-secret) shows how to make a good one, and what happens when your app doesn't have it.

Akamai sends its header only after you turn on "Send True Client IP Header". Leave "Allow Clients To Set True Client IP Header" off, or visitors can write it themselves.

Every customer of Bunny can [change the headers](https://bunny.net/docs/cdn/request-headers-to-origin) that it sends, `X-Real-IP` included. So with the list alone, another customer can make up an address. If that is good enough for you, let your app [fetch the list](../guides/keep-a-list-up-to-date.md), as [Bunny asks you to](https://bunny.net/docs/cdn/ip-addresses).

Imperva also sends `Incap-Client-IP`. Don't read it, because other customers can change it with a rule. They [can't do that](https://docs-cybersec.thalesgroup.com/bundle/cloud-application-security/page/rules/create-rule.htm) with `X-Forwarded-For`. [Its list](https://my.imperva.com/api/integration/v1/ips) has only a few ranges. In the rule with the secret, leave both "Rewrite if exists" and "Add new if missing" on.

## A tunnel

[ngrok's agent](https://ngrok.com/docs/gateway/agent) runs beside your app and connects to it from the same machine:

```ts
import { Hopwalk, ipRanges, proxy, specialRanges } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "ngrok",
      trust: ipRanges(specialRanges.loopback, {
        exclusive: "only the ngrok agent connects to this port",
      }),
      reads: { forwardedFor: 1 },
      edge: true,
    }),
  ],
});
```

The address is `STRONG`. This is for `ngrok http`. `ngrok tcp` and `ngrok tls` write no header, so don't use them for the same port.

ngrok [adds its value after the visitor's](https://ngrok.com/docs/gateway/endpoints/http#upstream-headers), in `X-Forwarded-For` and in `X-Forwarded-Proto`. For the address that is right. For the protocol hopwalk needs a single value. If your app asks for `request.protocol`, add `protocol: "x-forwarded-proto"` to `reads`. It is then right for everyone but a visitor who sends an `X-Forwarded-Proto` of their own, for whom it is always `http`.

For Cloudflare's tunnel, see [Cloudflare Tunnel](cloudflare.md#cloudflare-tunnel).
