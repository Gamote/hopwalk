# Choose your setup

Find what stands in front of your app, copy the settings, and go through the points below them. [Frameworks](frameworks.md) shows how to install hopwalk and connect the settings to your app. A setup that needs another package starts with the command that adds it.

| In front of your app                          | Settings                                                                                 |
| --------------------------------------------- | ---------------------------------------------------------------------------------------- |
| nothing                                       | [No proxy](#no-proxy)                                                                    |
| a reverse proxy you run                       | [nginx, Caddy, Traefik or HAProxy](#nginx-caddy-traefik-or-haproxy)                      |
| an ingress or a gateway                       | [Kubernetes](#kubernetes)                                                                |
| an AWS load balancer                          | [AWS load balancer](#aws-load-balancer), [Network Load Balancer](#network-load-balancer) |
| a Google Cloud load balancer                  | [Google Cloud load balancer](#google-cloud-load-balancer)                                |
| a load balancer that sends the PROXY protocol | [PROXY protocol](#proxy-protocol)                                                        |
| Cloudflare                                    | [Cloudflare](#cloudflare)                                                                |
| Cloudflare, through a tunnel                  | [Cloudflare Tunnel](#cloudflare-tunnel)                                                  |
| Fastly                                        | [Fastly](#fastly)                                                                        |
| two CDNs, where each request uses one         | [Cloudflare or Fastly](#cloudflare-or-fastly)                                            |
| something else for some of the requests       | [Two ways to your app](#two-ways-to-your-app)                                            |
| CloudFront                                    | [CloudFront](#cloudfront)                                                                |
| a platform that runs your code                | [AWS Lambda](#aws-lambda), [Vercel](#vercel), [Cloudflare Workers](#cloudflare-workers)  |
| your own server, which calls your API         | [A frontend server that calls your API](#a-frontend-server-that-calls-your-api)          |
| something else                                | [Another proxy](#another-proxy)                                                          |

If requests pass several proxies, list them all, starting with the one nearest to your app. For visitors who pass Cloudflare and then your load balancer, the list is `[loadBalancer, cloudflare]`.

Each section says whether the address you get is `STRONG` or `WEAK`. Others may be able to fake a `WEAK` one, and [How it works](../how-it-works.md#weak-and-strong) explains when that matters.

You get a `visitor` only when the address is `STRONG`, unless the settings say [`minimumAssurance: Assurance.WEAK`](../reference/settings.md#minimumassurance). The examples that give you a `WEAK` one do. Leave that line out once you have made the address `STRONG`.

The health checks of your platform have no visitor, so [leave them out](frameworks.md#health-checks).

## Find the addresses of your proxy

In `trust` you list the addresses that your proxy connects to your app from, so that hopwalk can tell its requests from everyone else's. The ones on this page that start with `10.` are examples, and yours will be different.

You will mostly write a range rather than a single address, because a load balancer can change its address within its network. `10.10.0.0/16` means every address that starts with `10.10.`, and `10.10.3.0/24` every one that starts with `10.10.3.`.

| Your proxy                  | Where to find its addresses                                                                          |
| --------------------------- | ---------------------------------------------------------------------------------------------------- |
| runs on the same machine    | `specialRanges.loopback`, which is ready-made                                                        |
| runs on your own server     | that server's address in your network                                                                |
| runs in Docker              | [the subnet of its Docker network](#do-i-have-to-change-the-settings-when-my-proxys-address-changes) |
| is a cloud load balancer    | its subnets, or the ranges its section below has                                                     |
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

If a CDN stands in front of your proxy, it goes second in the list, and `edge: true` moves to it. `cloudflare` has it built in.

The addresses of a CDN come with its list, so update that package regularly. And if your proxy moves to a network that you don't trust yet, there is no visitor until you add it. [Troubleshooting](troubleshooting.md#not_trusted) shows how to find the address.

## No proxy

```ts
import { Hopwalk } from "hopwalk";

const hopwalk = new Hopwalk();
```

The visitor is whoever connects, and hopwalk takes no address from a header. The address is `STRONG`, unless it looks like that of [a proxy missing from your settings](../how-it-works.md#a-proxy-missing-from-your-settings).

## nginx, Caddy, Traefik or HAProxy

These settings are for a proxy on the same machine as your app:

```ts
import { Hopwalk, ipRanges, proxy, specialRanges } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "nginx",
      trust: ipRanges(specialRanges.loopback, {
        exclusive: "only nginx on this machine connects to the app",
      }),
      reads: { forwardedFor: 1 },
    }),
  ],
});
```

With `exclusive` you promise that nothing else connects from these addresses, and that makes the address `STRONG`. If you can't promise it, write `trust: specialRanges.loopback` and the address is `WEAK`.

If the proxy runs on another machine, trust the address it connects from, as in `trust: ["10.0.0.5"]`. The address is then `WEAK`, or `STRONG` with `exclusive`, just as above. For a proxy that connects through a Unix socket, write `trust: exclusiveConnection("only nginx can open the socket")`, which gives you a `STRONG` one.

Make sure that nobody can go around the proxy: let the app listen on `127.0.0.1`, or block its port for everyone else.

The proxy also has to add the visitor's address to `X-Forwarded-For`, because otherwise hopwalk reads what the visitor wrote:

| Proxy                                                                                            | What to set                                                    | Behind another proxy, also set                                                                               |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#var_proxy_add_x_forwarded_for) | `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` | nothing                                                                                                      |
| [HAProxy](https://docs.haproxy.org/3.2/configuration.html#4-option%20forwardfor)                 | `option forwardfor`                                            | nothing                                                                                                      |
| [Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#defaults)                | nothing                                                        | [`trusted_proxies`](https://caddyserver.com/docs/caddyfile/options#trusted-proxies)                          |
| [Traefik](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/)           | nothing                                                        | [`forwardedHeaders.trustedIPs`](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/) |

In HAProxy, write that line without `if-none` and `except`. With `if-none`, HAProxy [adds nothing when the header is already there](https://docs.haproxy.org/3.2/configuration.html#4-option%20forwardfor), and with `except` it adds nothing for the networks you name. Either way, hopwalk would read what the visitor wrote.

Caddy and Traefik drop the `X-Forwarded-For` that they receive, unless it comes from an address you told them to trust. That is right while visitors connect to them directly. When a CDN or another proxy stands in front, its entry is dropped too. hopwalk then finds no address for it, or reports [`CLOUDFLARE_HEADERS_DISAGREE`](../reference/codes.md#anomalies) if it is Cloudflare. So give them the addresses of that proxy, and add it as the second one in `proxies`.

Leave Traefik's option [`notAppendXForwardedFor`](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/) off, because with it Traefik adds no address, and you get none, or one that somebody made up if you told Traefik to trust the sender.

### Pass on `https`

If your visitors use `https`, let the proxy write that down as well. Then name the header in your settings, as in `reads: { forwardedFor: 1, protocol: "x-forwarded-proto" }`, and [`request.protocol`](frameworks.md#http-or-https) is right:

| Proxy                                                                                  | What to set                                                           | Behind another proxy that has the certificate                                                                |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)    | `proxy_set_header X-Forwarded-Proto $scheme;`                         | leave that line out                                                                                          |
| [HAProxy](https://docs.haproxy.org/3.2/configuration.html#4.4-set-header)              | `http-request set-header X-Forwarded-Proto %[ssl_fc,iif(https,http)]` | leave that line out                                                                                          |
| [Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#defaults)      | nothing                                                               | [`trusted_proxies`](https://caddyserver.com/docs/caddyfile/options#trusted-proxies)                          |
| [Traefik](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/) | nothing                                                               | [`forwardedHeaders.trustedIPs`](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/) |

Without that line, nginx and HAProxy pass on what the visitor wrote, so visitors can choose the protocol of their own request. For everyone else there is no header, and hopwalk warns with [`PROTOCOL_MISSING`](troubleshooting.md#i-see-a-warning).

When another proxy stands in front, it is the one that visitors connect to. So write `protocol` in its entry and not in this one, and let this proxy pass the header on, as the last column says. `awsAlb` and `cloudflare` have `protocol` built in.

## Kubernetes

The ingress or gateway connects to your app from the cluster's pod network:

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "ingress",
      trust: ["10.0.0.0/16"], // your cluster's pod network
      reads: { forwardedFor: 1 },
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

Any pod can connect from that network, so the address is `WEAK`. A cluster can have more than one pod network, [as on GKE](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/multi-pod-cidr), and then all of them belong in `trust`. On Amazon EKS, pods [get their addresses from your VPC](https://docs.aws.amazon.com/eks/latest/userguide/managing-vpc-cni.html), so list the subnets that they run in.

If your app has to know [whether a visitor used `https`](frameworks.md#http-or-https), send the ingress a made-up `X-Forwarded-Proto` and look at what arrives. When it is right anyway, add `protocol: "x-forwarded-proto"` to `reads`.

### Keep the visitor's address on the way in

By default, Kubernetes [replaces the visitor's address](https://kubernetes.io/docs/tasks/access-application-cluster/create-external-load-balancer/#preserving-the-client-source-ip) on the way to the ingress with that of a node, which is one of the machines in your cluster. The ingress then reports the node as the visitor. What helps depends on the load balancer in front of the cluster:

- If it passes connections on unchanged, set `externalTrafficPolicy: Local` on the ingress's Service.
- If it opens connections of its own, let it send the [PROXY protocol](#proxy-protocol), and turn that on in the ingress as well.

Istio's guide [names the load balancers of each kind](https://istio.io/latest/docs/tasks/security/authorization/authz-ingress/). For a Network Load Balancer on AWS, [two more things](#network-load-balancer) have to be true. Cilium's own ingress [keeps the address with either policy](https://docs.cilium.io/en/stable/network/servicemesh/ingress/).

With `edge: true`, hopwalk refuses a private address from the ingress, so a node's private address ends in `REPORT_INVALID` and not in a wrong visitor. A public one still gets through, and so does every one if you write [`edge: { allowPrivate: true }`](../reference/settings.md#edge) for people in your own network. So open the app from a device whose address you know, and check that hopwalk gives you exactly this one. That two visitors get two different addresses proves nothing, since each can have come through another node.

### Several proxies in the cluster

If some requests pass a second proxy in the cluster, such as a gateway behind the ingress, or if you can't say how many they pass, add `repeats: true`:

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "cluster",
      trust: ["10.0.0.0/16"], // the network of the pods, without the nodes
      reads: { forwardedFor: 1 },
      repeats: true,
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

hopwalk then goes on from proxy to proxy until it finds an address outside this network, and that is the visitor's. The address is `WEAK`, as with one proxy.

Do this only after the [section above](#keep-the-visitors-address-on-the-way-in), and leave the nodes out of `trust`. While a node takes the visitor's place and its address is in `trust`, [a visitor can choose their own](../reference/settings.md#repeats).

On Amazon EKS, pods and nodes [share their subnets](https://docs.aws.amazon.com/eks/latest/userguide/cni-custom-network.html) unless you change that, so you can't leave the nodes out. Use `repeats` there only once the ingress sees the visitor's own address, and check that as described above.

### A proxy in front of the ingress

A CDN or an HTTP load balancer in front of the ingress goes second in the list. `edge: true` moves to it, except for `cloudflare`, which has it built in. The ingress has to see the address of this proxy and not a node's, so the section above applies here too. It also has to add to `X-Forwarded-For` instead of replacing it:

| Ingress or gateway                                                                                                                            | What to set                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| [F5 NGINX Ingress Controller](https://docs.f5.com/nginx-ingress-controller/configuration/global-configuration/configmap-resource/)            | nothing                                                  |
| [NGINX Gateway Fabric](https://github.com/nginx/nginx-gateway-fabric/blob/main/internal/controller/nginx/config/servers.go)                   | nothing                                                  |
| [HAProxy Ingress](https://haproxy-ingress.github.io/docs/configuration/keys/#forwardfor)                                                      | `forwardfor: update`                                     |
| [Traefik](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/)                                                        | `forwardedHeaders.trustedIPs`                            |
| [Envoy](https://www.envoyproxy.io/docs/envoy/latest/configuration/http/http_conn_man/headers#x-forwarded-for)                                 | `use_remote_address: true`                               |
| [Ingress NGINX](https://github.com/kubernetes/ingress-nginx/blob/main/docs/user-guide/nginx-configuration/configmap.md#use-forwarded-headers) | `use-forwarded-headers` and `compute-full-forwarded-for` |

An Envoy that you configure yourself needs its setting even when nothing stands in front of it. Without it, Envoy adds no address, and hopwalk reads what the visitor wrote. The same happens in HAProxy Ingress with `forwardfor: ignore` or `ifmissing`.

Ingress NGINX is retired and [gets no more security fixes](https://github.com/kubernetes/ingress-nginx/blob/main/README.md), so choose another one for a new cluster.

## AWS load balancer

```sh
pnpm add @hopwalk/proxy-aws-alb
```

This is for an Application Load Balancer:

```ts
import { Hopwalk, ipRanges } from "hopwalk";
import { awsAlb } from "@hopwalk/proxy-aws-alb";

const hopwalk = new Hopwalk({
  proxies: [
    awsAlb({
      // the load balancer's subnets
      trust: ipRanges(["10.10.1.0/24", "10.10.2.0/24"], {
        exclusive: "the security group lets only the load balancer in",
      }),
    }),
  ],
});
```

The address is `STRONG` because of `exclusive`. If you pass the list of subnets alone, it is `WEAK`.

For `exclusive` to be true, the app's security group must let in only the load balancer. AWS shows [how to set that up](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-update-security-groups.html). The load balancer must also append to `X-Forwarded-For`, which is [what it does by default](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/x-forwarded-headers.html). In `preserve` mode it passes on what the visitor wrote, and hopwalk would read that. If you turned on client port preservation, set `allowPort: true`.

The load balancer's own health checks are recognized and never returned as a visitor.

### Network Load Balancer

A Network Load Balancer works on connections and doesn't read the request, so it writes no header. It can [keep the visitor's address](https://docs.aws.amazon.com/elasticloadbalancing/latest/network/edit-target-group-attributes.html#client-ip-preservation) on the connection instead. Your app then sees the visitor directly, and you need [no proxy](#no-proxy) in the settings, as long as both of these are true:

- "Preserve client IP addresses" is on for the target group. With TCP or TLS it is off by default if you registered your targets by IP address.
- Your visitors and your targets use the same version of IP. When an IPv6 visitor reaches an IPv4 target, or the other way round, AWS puts the load balancer's own address there.

If one of them isn't true, hopwalk takes the load balancer for the visitor and gives you its address as `STRONG`. That is usually a private one, which an allow-list for your own network would let in. In that case, and for requests through AWS PrivateLink, turn on the PROXY protocol for the target group and use [the settings for it](#proxy-protocol).

The load balancer can also [have the certificate](https://docs.aws.amazon.com/elasticloadbalancing/latest/network/load-balancer-listeners.html). Your app then sees plain `http`, and nothing in the request says that the visitor used `https`. `request.protocol` is `http` for everyone, and a redirect to `https` would never end. If all your visitors use `https`, say so in the adapter's `input`:

```sh
pnpm add @hopwalk/adapter-node
```

```ts
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import { nodeInput } from "@hopwalk/adapter-node";
import { Hopwalk } from "hopwalk";

const hopwalkFastify = fastifyAdapter(new Hopwalk(), {
  input: (request) => ({ ...nodeInput(request), protocol: "https" }),
});
```

If the load balancer also takes `http`, send that to another port of your app, because nothing else tells the two apart. With the PROXY protocol, the load balancer is a proxy in your settings and answers for the visitor. Write it with [`defineProxy`](write-a-proxy.md#read-the-address-with-your-own-code) then, and add `protocol: () => "https"`.

## Google Cloud load balancer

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

## PROXY protocol

The PROXY protocol sends the visitor's address ahead of the request, outside the headers. Node doesn't read it, so let a reverse proxy do that and write the address in a header. In nginx:

```nginx
listen 80 proxy_protocol;
proxy_set_header X-Forwarded-For "$http_x_forwarded_for, $proxy_protocol_addr";
```

The second line keeps the header that arrived and adds the address from the PROXY protocol at its end. Let only the load balancer reach that port, since anyone else could send any address they like.

Then use the settings for [nginx](#nginx-caddy-traefik-or-haproxy). The load balancer itself doesn't go in the list, because nginx has already read what it sent. A CDN in front of the load balancer does, as the second one after nginx.

If your own code reads the PROXY protocol, declare the load balancer like this and [pass the address on](frameworks.md#pass-on-a-proxy-protocol-address):

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "load-balancer",
      trust: ["10.10.0.0/20"], // the addresses the load balancer connects from
      reads: { proxyProtocol: true },
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

The address is `WEAK`, or `STRONG` if you can promise with `exclusive` that only the load balancer connects from there.

Don't add `protocol` to `reads` here. A load balancer that only passes connections on writes no header, so you would read what the visitor wrote. Without it, `request.protocol` stays what your framework says, which is right when your app has the certificate.

## Cloudflare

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

`cloudflareRanges` is [the list of addresses that Cloudflare publishes](https://www.cloudflare.com/ips/). Requests from a range that Cloudflare added later are refused, so [keep the list up to date](#keep-a-cdns-list-up-to-date).

All Cloudflare customers share these addresses, and [a Worker of another customer can send your app any address](https://developers.cloudflare.com/fundamentals/reference/http-headers/#cf-connecting-ip-in-worker-subrequests). So the address is `WEAK`.

In any case, let your firewall accept traffic only from Cloudflare. [Its guide](https://developers.cloudflare.com/fundamentals/concepts/cloudflare-ip-addresses/) shows how.

A few settings of your zone change [the headers that Cloudflare sends](../reference/settings.md#cloudflare). If you changed Pseudo IPv4, the True-Client-IP header or "Remove visitor IP headers", declare that in the options too.

If one of your own Workers calls your app, add its zone (the domain it runs under) with `workerZones: ["example.com"]`. Cloudflare [marks every request that a Worker sends](https://developers.cloudflare.com/fundamentals/reference/http-headers/#cf-worker), and hopwalk returns no address when it doesn't know the zone.

### Make Cloudflare's address `STRONG`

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

### Cloudflare Tunnel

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

If `cloudflared` runs in a container or on another machine, trust [the address it connects from](#find-the-addresses-of-your-proxy) instead. Keep `exclusive` only if nothing else can connect from there. Leave it out as well if the tunnel has [a route to your private network](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/private-net/cloudflared/connect-cidr/) that includes the app, because the people who use this route can write the header themselves.

### Cloudflare in front of a load balancer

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

### Cloudflare for some hostnames only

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

## Fastly

```sh
pnpm add @hopwalk/ranges-fastly
```

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { fastlyRanges } from "@hopwalk/ranges-fastly";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "fastly",
      trust: fastlyRanges,
      reads: { header: "fastly-client-ip" },
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

Fastly [keeps a `Fastly-Client-IP` that the visitor sent](https://www.fastly.com/documentation/reference/http/http-headers/Fastly-Client-IP/) unless your VCL overwrites it, so add this to `vcl_recv`:

```vcl
if (fastly.ff.visits_this_service == 0 && req.restarts == 0) {
  set req.http.Fastly-Client-IP = client.ip;
}
```

`fastlyRanges` is [the list of addresses that Fastly publishes](https://api.fastly.com/public-ip-list). All Fastly customers share them, so the address is `WEAK`. [Keep the list up to date](#keep-a-cdns-list-up-to-date), because requests from a range that Fastly added later are refused.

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

The address is `WEAK`, as with each of the two alone. [Fastly](#fastly) needs its VCL here as well.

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

The address of a visitor is `WEAK` here, as with Cloudflare alone, and that of a colleague is `STRONG`.

If Cloudflare stands on both ways, put `cloudflare` in both lists and give one of them a `name` of its own.

The two ways have to begin at different addresses. If the load balancer and the gateway connect from the same ones, your app can listen on two ports, one for each way, with a `Hopwalk` of its own for each. Your firewall then has to keep the two apart. Proxies that can add a header to a request, such as [nginx](#nginx-caddy-traefik-or-haproxy), may instead each send a secret of their own, which you check with a [`credential`](../reference/settings.md#credential). An AWS load balancer has [no setting for that](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/header-modification.html).

## CloudFront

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

`awsCloudfrontRanges` has the addresses from which CloudFront connects to your server. AWS publishes them in [its list](https://docs.aws.amazon.com/vpc/latest/userguide/aws-ip-ranges.html) as `CLOUDFRONT_ORIGIN_FACING` and changes them several times a year, so [keep the list up to date](#keep-a-cdns-list-up-to-date). All CloudFront customers share them, so the address is `WEAK`.

To make it `STRONG`, let CloudFront send a secret header and let the load balancer [refuse requests without it](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/restrict-access-to-load-balancer.html). Then add `treatAsStrong: "the load balancer requires our secret header"` to the CloudFront proxy.

CloudFront can also send a header called `CloudFront-Viewer-Address`. You don't need it, and it carries a port as well.

If your app has to know [whether a visitor used `https`](frameworks.md#http-or-https), let CloudFront send [`CloudFront-Forwarded-Proto`](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/adding-cloudfront-headers.html), which you turn on in an origin request policy. Then write `reads: { forwardedFor: 1, protocol: "cloudfront-forwarded-proto" }`.

## Keep a CDN's list up to date

When a CDN uses a new range and your list doesn't have it yet, hopwalk refuses the visitors who come through it, and [a redirect to `https`](frameworks.md#http-or-https) can send them in a circle. Cloudflare's ranges [do not change frequently](https://developers.cloudflare.com/fundamentals/concepts/cloudflare-ip-addresses/), and Fastly [announces a change in advance](https://www.fastly.com/documentation/reference/api/utils/public-ip-list/), so for these two it is enough to update the package now and then. AWS changes the list for CloudFront several times a year, so update that package often, or let your app fetch the list itself.

It is more serious if you made the CDN optional with `required: false`, because you then get [the CDN's address instead of the visitor's](../reference/settings.md#options-of-every-proxy). With CloudFront nothing warns you, and straight to your app or behind a load balancer with `exclusive`, that address is even `STRONG`. So leave CloudFront required unless your app fetches the list.

`replaceableRanges` makes a set whose list you can replace while your app runs. hopwalk never downloads anything by itself, so that part is your own code:

```ts
import { Assurance, Hopwalk, replaceableRanges } from "hopwalk";
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";

const ranges = replaceableRanges(cloudflareRanges);

const hopwalk = new Hopwalk({
  proxies: [cloudflare({ trust: ranges })],
  minimumAssurance: Assurance.WEAK,
});

async function download() {
  const pages = ["https://www.cloudflare.com/ips-v4", "https://www.cloudflare.com/ips-v6"];
  const texts = await Promise.all(
    pages.map(async (page) => {
      const response = await fetch(page, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`${page} answered ${response.status}`);
      return response.text();
    }),
  );
  return texts.flatMap((text) => text.split(/\s+/));
}

async function refresh() {
  try {
    const result = ranges.replace(await download());
    if (!result.replaced) console.error("Cloudflare's new list was refused:", result.message);
  } catch (error) {
    console.error("Cloudflare's list could not be read:", error);
  }
}

void refresh();
setInterval(refresh, 24 * 60 * 60 * 1000).unref();
```

Your app starts with the list from the package, so it never waits for Cloudflare. After `replace`, the next request is checked against the new list.

A download can go wrong, so `replace` looks at the new list first. If it is empty, an error page, another vendor's list or has lost more than a quarter of its addresses, the old list stays and `message` says why. A smaller loss is taken, since vendors do give up ranges. If a line was only cut off, the visitors who come through it get no address until the next download. Look out for these two lines in your log, because nothing else tells you that the list is getting old. If the vendor really did give up a large part of its addresses, update the package.

For CloudFront, give `awsCloudfrontRanges` to `replaceableRanges`, change the name in the two log lines, and use this `download`:

```ts
interface AwsRanges {
  readonly prefixes: readonly { ip_prefix: string; service: string }[];
  readonly ipv6_prefixes: readonly { ipv6_prefix: string; service: string }[];
}

export async function download() {
  const response = await fetch("https://ip-ranges.amazonaws.com/ip-ranges.json", {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`AWS answered ${response.status}`);
  const { prefixes, ipv6_prefixes } = (await response.json()) as AwsRanges;
  const isCloudFront = ({ service }: { service: string }) => service === "CLOUDFRONT_ORIGIN_FACING";
  return [
    ...prefixes.filter(isCloudFront).map((range) => range.ip_prefix),
    ...ipv6_prefixes.filter(isCloudFront).map((range) => range.ipv6_prefix),
  ];
}
```

Take exactly this `service`. AWS also has one called `CLOUDFRONT`, with many more addresses, and hopwalk can't tell that they aren't the ones you meant.

And this one is for Fastly, with `fastlyRanges`:

```ts
interface FastlyRanges {
  readonly addresses: readonly string[];
  readonly ipv6_addresses: readonly string[];
}

export async function download() {
  const response = await fetch("https://api.fastly.com/public-ip-list", {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Fastly answered ${response.status}`);
  const { addresses, ipv6_addresses } = (await response.json()) as FastlyRanges;
  return [...addresses, ...ipv6_addresses];
}
```

AWS Lambda [freezes your app between requests](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html), and a timer with it, so update the package there.

A new list doesn't make the address stronger. It stays `WEAK`, because all customers of the CDN share its ranges. If your CDN can send a secret with every request, [a `credential`](../reference/settings.md#credential) needs no list at all.

This is made for a vendor's list. For proxies of your own, trust their network, which stays the same when a machine is replaced.

## AWS Lambda

```sh
pnpm add hopwalk @hopwalk/adapter-aws-lambda
```

AWS puts the visitor's address in the event, so the settings can stay empty:

```ts
import { Assurance, Hopwalk } from "hopwalk";
import { type AwsLambdaEventLike, awsLambdaInput } from "@hopwalk/adapter-aws-lambda";

const hopwalk = new Hopwalk({ minimumAssurance: Assurance.WEAK });

export async function handler(event: AwsLambdaEventLike) {
  const { visitor } = hopwalk.resolve(awsLambdaInput(event));
  return { statusCode: 200, body: visitor?.ip ?? "unknown" };
}
```

This works for function URLs and for API Gateway. The address is `WEAK`, because hopwalk can't see who else may call your function. If only the function URL may, say so. The address is then `STRONG`, and the settings need no `minimumAssurance`:

```ts
import { Hopwalk } from "hopwalk";
import { type AwsLambdaEventLike, awsLambdaInput } from "@hopwalk/adapter-aws-lambda";

const hopwalk = new Hopwalk();

export function resolveEvent(event: AwsLambdaEventLike) {
  const input = awsLambdaInput(event, { treatAsStrong: "only the function URL may invoke it" });
  return hopwalk.resolve(input);
}
```

With Cloudflare or CloudFront in front, add it to `proxies` as above. When Cloudflare stands in front of an edge-optimized REST API, you can see the anomaly `CLOUDFLARE_HEADERS_DISAGREE` although the address is right.

### A load balancer that calls your function

```sh
pnpm add @hopwalk/proxy-aws-alb
```

The event of an Application Load Balancer doesn't name the visitor's address separately, so you add the load balancer to the settings. The address is `WEAK` here too, until you give `awsLambdaInput` a `treatAsStrong` as above:

```ts
import { Assurance, exclusiveConnection, Hopwalk } from "hopwalk";
import { awsAlb } from "@hopwalk/proxy-aws-alb";

const hopwalk = new Hopwalk({
  proxies: [
    awsAlb({ trust: exclusiveConnection("only the load balancer may invoke the function") }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

If your function has both a function URL and a load balancer, use separate settings for each. With the load balancer's settings, a visitor who calls the function URL could make up an address. Choose by the event:

```ts
import { Assurance, exclusiveConnection, Hopwalk } from "hopwalk";
import { type AwsLambdaEventLike, awsLambdaInput } from "@hopwalk/adapter-aws-lambda";
import { awsAlb } from "@hopwalk/proxy-aws-alb";

const direct = new Hopwalk({ minimumAssurance: Assurance.WEAK });
const behindLoadBalancer = new Hopwalk({
  proxies: [awsAlb({ trust: exclusiveConnection("used only for events of the load balancer") })],
  minimumAssurance: Assurance.WEAK,
});

export function resolveEvent(event: AwsLambdaEventLike) {
  const hopwalk = "elb" in event.requestContext ? behindLoadBalancer : direct;
  return hopwalk.resolve(awsLambdaInput(event));
}
```

### With the Lambda Web Adapter

The [Lambda Web Adapter](https://aws.github.io/aws-lambda-web-adapter/) runs a web app on Lambda as it is, by calling it over HTTP inside the function. Your app then sees no event, but the adapter [sends the part with the visitor's address](https://aws.github.io/aws-lambda-web-adapter/features/request-context.html) as JSON in the header `X-Amzn-Request-Context`. Read it with your own code:

```ts
import { Assurance, defineProxy, Hopwalk, specialRanges } from "hopwalk";

export const hopwalk = new Hopwalk({
  proxies: [
    defineProxy({
      name: "lambda-web-adapter",
      trust: specialRanges.loopback,
      reads: { headers: ["x-amzn-request-context"] },
      read: (at) => {
        const context = JSON.parse(at.value("x-amzn-request-context") ?? "{}");
        return at.report(context.http?.sourceIp ?? context.identity?.sourceIp);
      },
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

A function URL and an HTTP API have the address [in `http`](https://docs.aws.amazon.com/lambda/latest/dg/urls-invocation.html#urls-payloads), a REST API has it in `identity`. The adapter [writes the header anew](https://github.com/aws/aws-lambda-web-adapter/blob/main/src/lib.rs) on every request, so a visitor can't send their own. The address is `WEAK`, as on Lambda without the adapter.

The event of a load balancer has no such field, and you get no address. Use [`awsAlb`](#a-load-balancer-that-calls-your-function) with `trust: specialRanges.loopback` there.

## Vercel

```ts
import { Assurance, ConnectionKind, exclusiveConnection, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "vercel",
      trust: exclusiveConnection("Vercel runs this function"),
      reads: { forwardedFor: 1 },
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});

export function GET(request: Request) {
  const { visitor } = hopwalk.resolve({
    connection: { kind: ConnectionKind.PLATFORM, name: "vercel" },
    headers: request.headers,
  });
  return new Response(visitor?.ip ?? "unknown");
}
```

Vercel [overwrites `X-Forwarded-For`](https://vercel.com/docs/headers/request-headers#x-forwarded-for), so a visitor can't fake it. The address is `WEAK`, as on every platform that calls your code. If you put your own proxy in front of Vercel, you get the address of that proxy.

## Cloudflare Workers

When your app itself runs on Workers, Cloudflare is the platform, and again the address is `WEAK`:

```ts
import { Assurance, ConnectionKind, exclusiveConnection, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "cloudflare",
      trust: exclusiveConnection("Cloudflare runs this Worker"),
      reads: { header: "cf-connecting-ip" },
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});

export default {
  fetch(request: Request) {
    const { visitor } = hopwalk.resolve({
      connection: { kind: ConnectionKind.PLATFORM, name: "cloudflare-workers" },
      headers: request.headers,
    });
    return new Response(visitor?.ip ?? "unknown");
  },
};
```

## A frontend server that calls your API

Some requests to an API don't come from a visitor but from a server of yours, such as the one that renders your pages. Which settings the API needs depends on whose address it wants.

If it wants the visitor's, the frontend server is one more proxy:

```ts
import { Hopwalk, ipRanges, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "frontend",
      trust: ipRanges(["10.0.0.7"], {
        exclusive: "only the frontend server has this address",
      }),
      reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
    }),
  ],
});
```

The address is `STRONG` because of `exclusive`, and `WEAK` with `trust: ["10.0.0.7"]`.

The frontend server finds out who its visitor is with settings of its own. `headersForNextService()` then gives you the headers for the API, with the visitor's address and whether they used `http` or `https`:

```ts
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import Fastify from "fastify";
import { Hopwalk } from "hopwalk";

const hopwalk = new Hopwalk(); // with the proxies in front of the frontend server
const hopwalkFastify = fastifyAdapter(hopwalk);

const app = Fastify();
await app.register(hopwalkFastify);

app.get("/", async (request) => {
  const headers = hopwalkFastify.resolve(request).headersForNextService();
  const answer = await fetch("http://api.internal:4000/", { headers });
  return answer.json();
});

await app.listen({ port: 3000 });
```

Never pass on the header that came in. A visitor can write it, and the API would take whatever address they made up. Use these headers only for services of your own, because anyone else would learn your visitor's address.

The address is that of the `visitor`, and without one the API gets none. The API can't see how sure the frontend server was. So give `minimumAssurance` on the frontend server the strength that the API needs, which is `STRONG` when you leave it out as here. If you write `WEAK` there, take the address for `WEAK` in the API too, by leaving `exclusive` out.

If the calls go through a load balancer in front of the API, the frontend server comes after it in the list, with `required: false`. Visitors who call the API directly are then found as well.

When the frontend server calls for itself, as in a scheduled job, there is no visitor. It sends no `X-Forwarded-For`, so the API finds none either, and hopwalk reports `REPORT_MISSING`. If the frontend server connects straight to the API, you can keep that out of your alerts: give those calls a `User-Agent` of their own and name it in [`healthCheck`](../reference/settings.md#healthcheck). Behind a load balancer that isn't possible, because `healthCheck` works only for the first proxy. Leave `REPORT_MISSING` from the frontend server out of your alerts there.

If the API wants the address of the frontend server itself, as for an allow-list, leave the server out of `proxies` and let it send no `X-Forwarded-For` at all. With the header, it looks like [a proxy missing from your settings](../how-it-works.md#a-proxy-missing-from-your-settings), and its address is only `WEAK`.

### Pass a whole request on

An app that hands requests on to another service is a proxy itself, and the service behind it needs the settings above. Give `headersForNextService` the headers of the request. It takes out `Connection` and those that say who the visitor is, whoever wrote them, and leaves the rest as it is. In Fastify, [`@fastify/http-proxy`](https://github.com/fastify/fastify-http-proxy) has a place for it:

```sh
pnpm add @fastify/http-proxy
```

```ts
import httpProxy from "@fastify/http-proxy";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import Fastify from "fastify";
import { Hopwalk } from "hopwalk";

const hopwalkFastify = fastifyAdapter(new Hopwalk()); // with your own settings

const app = Fastify();
await app.register(hopwalkFastify);
await app.register(httpProxy, {
  upstream: "http://orders.internal:3000",
  prefix: "/orders",
  replyOptions: {
    rewriteRequestHeaders: (request, headers) =>
      hopwalkFastify.resolve(request).headersForNextService(headers),
  },
});
```

For WebSockets the package asks [another function](https://github.com/fastify/fastify-http-proxy#wsclientoptions), `rewriteRequestHeaders` in `wsClientOptions`, and sends only the cookie until you write one. Let it return `hopwalkFastify.resolve(request).headersForNextService({ cookie: request.headers.cookie })`. The request is its second argument.

In Express, [`http-proxy-middleware`](https://github.com/chimurai/http-proxy-middleware) has already copied the visitor's headers when it calls your code. So first take away what `headersForNextService` leaves out:

```sh
pnpm add http-proxy-middleware
```

```ts
import { expressAdapter } from "@hopwalk/adapter-express";
import express from "express";
import { Hopwalk } from "hopwalk";
import { createProxyMiddleware } from "http-proxy-middleware";

const hopwalkExpress = expressAdapter(new Hopwalk()); // with your own settings

const app = express();
app.use(hopwalkExpress);
app.use(
  "/orders",
  createProxyMiddleware<express.Request>({
    target: "http://orders.internal:3000",
    on: {
      proxyReq: (outgoing, req) => {
        const result = hopwalkExpress.resolve(req);
        const kept = result.headersForNextService(req.headers);
        for (const name of Object.keys(req.headers)) {
          if (!(name in kept)) outgoing.removeHeader(name);
        }
        for (const [name, value] of Object.entries(result.headersForNextService())) {
          outgoing.setHeader(name, value);
        }
      },
    },
  }),
);
```

For WebSockets, which you turn on with `ws: true`, the package calls `proxyReqWs` in place of `proxyReq`, with the same two arguments. Give it the same function, but let it end with `outgoing.setHeader("connection", "Upgrade")`, because a WebSocket can't start without that header. If you leave `proxyReqWs` out, the next service gets every address that the visitor made up. These requests never reach `app.use`, so hopwalk warns once with `ADAPTER_REGISTERED_LATE`, which you can ignore here.

[The reference](../reference/result.md#headersfornextservice) says which headers go and which stay. A secret that your own proxy sends stays, for example.

## Another proxy

For a proxy or a host that isn't on this page, look up two things in its documentation.

The first is which addresses it connects from, because they go in `trust`. If other customers share them, the result is `WEAK`. If its documentation doesn't name any, [log the address](#find-the-addresses-of-your-proxy) that requests come from.

The second is how it passes on the visitor's address, which tells you what to write in `reads`:

- `{ forwardedFor: 1 }` when it adds the address to the end of `X-Forwarded-For`, or `2` when it adds two
- `{ header: "x-real-ip" }` when it writes the address to a separate header

If your app has to know [whether a visitor used `https`](frameworks.md#http-or-https), look for a header with `http` or `https` as well, and add it to `reads` as `protocol`.

If it writes a port after the address, as in `203.0.113.7:4711`, add `allowPort: true` to the proxy. If it is the outermost one, facing the internet, add [`edge: true`](../reference/settings.md#edge), so that hopwalk refuses private addresses from it.

A header is safe only if the proxy overwrites it on every request. If the documentation doesn't say so, send a made-up one and look at what arrives. A proxy that adds to `X-Forwarded-For` is best read with `forwardedFor`, even when it also sends a header like `X-Real-IP`.

These hosts and CDNs say in their documentation what they send:

| Host or CDN                                                                                                                                  | `reads`                          |
| -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| [Akamai](https://techdocs.akamai.com/property-mgr/docs/origin-server)                                                                        | `{ header: "true-client-ip" }`   |
| [DigitalOcean App Platform](https://docs.digitalocean.com/support/where-can-i-find-the-client-ip-address-of-a-request-connecting-to-my-app/) | `{ header: "do-connecting-ip" }` |
| [Fly.io](https://docs.fly.io/networking/request-headers)                                                                                     | `{ forwardedFor: 2 }`            |
| [Heroku](https://devcenter.heroku.com/articles/http-routing#heroku-headers)                                                                  | `{ forwardedFor: 1 }`            |
| [Railway](https://docs.railway.com/networking/public-networking/specs-and-limits)                                                            | `{ header: "x-real-ip" }`        |

Akamai sends its header only after you turn on "Send True Client IP Header". Leave "Allow Clients To Set True Client IP Header" off, or visitors can write it themselves. DigitalOcean doesn't say whether it replaces a header that the visitor sent, so check that with a made-up one before you rely on the address.

Railway and Fly.io publish no addresses for `trust`. Log the address that a few requests come from, and trust the whole [private range](../reference/settings.md#specialranges) that it belongs to, because the single address can change. Both also have a private network, over which your other services can reach the app and write the header themselves:

- Railway's staff say that its edge [overwrites `X-Real-IP` on every request](https://station.railway.com/questions/need-authoritative-client-ip-proxy-tru-090eac86), as it works today and not as a promise. A request over [the private network](https://docs.railway.com/networking/private-networking) skips the edge, so leave the address `WEAK`. If Cloudflare stands in front of Railway, don't add it to `proxies`. The edge already takes the visitor's address from Cloudflare, though the staff confirm that only for requests that Cloudflare sends over IPv4, so compare the result with an address you know.
- On Fly.io, let the app listen on `0.0.0.0` and not on `::`. The private network uses only IPv6, so the app is then [reachable only through Fly's proxy](https://community.fly.io/t/security-guidance-verifying-fly-proxy-socket-peers-and-forwarded-headers/28891).

If none of this fits, [write a proxy](write-a-proxy.md) with your own code.
