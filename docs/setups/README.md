# Choose your setup

Find what stands in front of your app, copy the settings, and go through the points below them. [Frameworks](../frameworks/README.md) shows how to install hopwalk and connect the settings to your app. A setup that needs another package starts with the command that adds it.

| In front of your app                          | Settings                                                                                                                                                                                                                                                                     |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| nothing                                       | [No proxy](#no-proxy)                                                                                                                                                                                                                                                        |
| a reverse proxy you run                       | [nginx](nginx.md), [Caddy](caddy.md), [Traefik](traefik.md), [HAProxy](haproxy.md)                                                                                                                                                                                           |
| an ingress or a gateway                       | [Kubernetes](kubernetes.md)                                                                                                                                                                                                                                                  |
| an AWS load balancer                          | [AWS load balancer](aws-load-balancer.md), [Network Load Balancer](aws-load-balancer.md#network-load-balancer)                                                                                                                                                               |
| a Google Cloud load balancer                  | [Google Cloud load balancer](google-cloud.md)                                                                                                                                                                                                                                |
| a load balancer of another cloud              | [Alibaba Cloud, Azure Application Gateway, DigitalOcean, Oracle Cloud](another-proxy.md#a-load-balancer-in-your-own-network)                                                                                                                                                 |
| a load balancer that sends the PROXY protocol | [PROXY protocol](proxy-protocol.md)                                                                                                                                                                                                                                          |
| Cloudflare                                    | [Cloudflare](cloudflare.md)                                                                                                                                                                                                                                                  |
| Cloudflare, through a tunnel                  | [Cloudflare Tunnel](cloudflare.md#cloudflare-tunnel)                                                                                                                                                                                                                         |
| Fastly                                        | [Fastly](fastly.md)                                                                                                                                                                                                                                                          |
| two CDNs, where each request uses one         | [Cloudflare or Fastly](several-ways.md#cloudflare-or-fastly)                                                                                                                                                                                                                 |
| something else for some of the requests       | [Two ways to your app](several-ways.md#two-ways-to-your-app)                                                                                                                                                                                                                 |
| CloudFront                                    | [CloudFront](cloudfront.md)                                                                                                                                                                                                                                                  |
| Azure Front Door                              | [Azure Front Door](azure-front-door.md)                                                                                                                                                                                                                                      |
| another CDN                                   | [Akamai, Bunny, Imperva](another-proxy.md#a-cdn)                                                                                                                                                                                                                             |
| a platform that runs your code                | [AWS Lambda](aws-lambda.md), [Lambda Web Functions](aws-lambda.md#web-functions), [Azure App Service](azure-app-service.md), [Clever Cloud](clever-cloud.md), [Netlify](netlify.md), [Sevalla](sevalla.md), [Vercel](vercel.md), [Cloudflare Workers](cloudflare-workers.md) |
| another host that runs your app               | [Azure Container Apps, DigitalOcean App Platform, Fly.io, Heroku, Northflank, Railway](another-proxy.md#a-host-that-runs-your-app)                                                                                                                                           |
| ngrok                                         | [ngrok](another-proxy.md#a-tunnel)                                                                                                                                                                                                                                           |
| your own server, which calls your API         | [A frontend server that calls your API](../guides/call-another-service.md#a-frontend-server-that-calls-your-api)                                                                                                                                                             |
| something else                                | [Another proxy](another-proxy.md)                                                                                                                                                                                                                                            |

If requests pass several proxies, list them all, starting with the one nearest to your app. For visitors who pass Cloudflare and then your load balancer, the list is `[loadBalancer, cloudflare]`.

Each page says whether the address you get is `STRONG` or `WEAK`. Others may be able to fake a `WEAK` one, and [How it works](../how-it-works.md#weak-and-strong) explains when that matters.

You get a `visitor` only when the address is `STRONG`, unless the settings say [`minimumAssurance: Assurance.WEAK`](../reference/settings.md#minimumassurance). The examples that give you a `WEAK` one do. Leave that line out once you have made the address `STRONG`.

The health checks of your platform have no visitor, so [leave them out](../guides/README.md#health-checks).

## Find the addresses of your proxy

In `trust` you list the addresses that your proxy connects to your app from, so that hopwalk can tell its requests from everyone else's. The ones on these pages that start with `10.` are examples, and yours will be different.

You will mostly write a range rather than a single address, because a load balancer can change its address within its network. `10.10.0.0/16` means every address that starts with `10.10.`, and `10.10.3.0/24` every one that starts with `10.10.3.`.

| Your proxy                  | Where to find its addresses                                                                          |
| --------------------------- | ---------------------------------------------------------------------------------------------------- |
| runs on the same machine    | `specialRanges.loopback`, which is ready-made                                                        |
| runs on your own server     | that server's address in your network                                                                |
| runs in Docker              | [the subnet of its Docker network](#do-i-have-to-change-the-settings-when-my-proxys-address-changes) |
| is a cloud load balancer    | its subnets, or the ranges that its page has                                                         |
| is a Kubernetes ingress     | the range of the cluster's pod network                                                               |
| is a CDN such as Cloudflare | the list that the CDN publishes                                                                      |

If you still don't know, deploy your app, send it a request through the proxy and log `result.connection.ip`. That is the address the proxy connected from. Look up which network it belongs to, and trust that network only if strangers can't connect to your app from there.

If you forget a range, hopwalk doesn't recognize the proxy, and there is no visitor. You notice that at once, unless you marked the proxy as [`required: false`](../reference/settings.md#options-of-every-proxy). A range that is too wide is the dangerous mistake, because anyone else who can connect from it can make up an address.

A range that your CDN has given up is dangerous in the same way, since whoever uses those addresses now is taken for the CDN. Cloudflare's page [lists the ranges it removed](https://www.cloudflare.com/ips/), for example. So when you update a list yourself, replace all of it instead of adding what is new.

### Do I have to change the settings when my proxy's address changes?

No, as long as the new address is inside a range that you trust. With `10.10.0.0/16` in `trust`, your load balancer can move from `10.10.3.21` to `10.10.7.4`, and nothing has to change.

In Docker this happens all the time, because a container can get [a new address whenever it starts](https://docs.docker.com/compose/how-tos/networking/). The address always comes from the subnet of its network, so trust the subnet. Docker chooses one for you unless you [write it down](https://docs.docker.com/reference/compose-file/networks/#ipam), as in this Compose file:

```yaml
networks:
  default:
    ipam:
      config:
        - subnet: 172.28.0.0/16
```

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "nginx",
      trust: ["172.28.0.0/16"], // the subnet from the Compose file
      reads: { forwardedFor: 1 },
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

Every container in the network can connect to your app, so the address is `WEAK`. Give only the proxy a `ports` entry, and not the app. Docker [passes some requests on itself](https://coolify.io/docs/troubleshoot/applications/wrong-client-ip), and they come from the address that the host has in this network, its gateway address. It is in the subnet too, so a visitor who reached the app's own port could make up an address. The gateway address can also take the place of a visitor who comes to your proxy over IPv6. With `edge: true` you then get no address instead of this one. The page behind the link shows how to turn on IPv6 for the network, which gives it a second subnet to add to `trust`. For the same reason, [`repeats`](../reference/settings.md#repeats) isn't safe with the whole subnet.

If a CDN stands in front of your proxy, it goes second in the list, and `edge: true` moves to it. `azureFrontDoor` and `cloudflare` have it built in.

The addresses of a CDN come with its list, so update that package regularly. And if your proxy moves to a network that you don't trust yet, there is no visitor until you add it. [Troubleshooting](../guides/troubleshooting.md#not_trusted) shows how to find the address.

## No proxy

```ts
import { Hopwalk } from "hopwalk";

const hopwalk = new Hopwalk();
```

The visitor is whoever connects, and hopwalk takes no address from a header. The address is `STRONG`, unless it looks like that of [a proxy missing from your settings](../how-it-works.md#a-proxy-missing-from-your-settings).
