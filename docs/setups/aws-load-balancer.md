# AWS load balancer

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

The address is `STRONG` because of `exclusive`. If you pass the list of subnets alone, it is `WEAK`, and you need `minimumAssurance: Assurance.WEAK` to get it.

For `exclusive` to be true, the app's security group must let in only the load balancer. AWS shows [how to set that up](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-update-security-groups.html). The load balancer must also append to `X-Forwarded-For`, which is [what it does by default](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/x-forwarded-headers.html). In `preserve` mode it passes on what the visitor wrote, and hopwalk would read that. If you turned on client port preservation, set `allowPort: true`.

The load balancer's own health checks are recognized and never returned as a visitor.

## Network Load Balancer

A Network Load Balancer works on connections and doesn't read the request, so it writes no header. It can [keep the visitor's address](https://docs.aws.amazon.com/elasticloadbalancing/latest/network/edit-target-group-attributes.html#client-ip-preservation) on the connection instead. Your app then sees the visitor directly, and you need [no proxy](README.md#no-proxy) in the settings, as long as both of these are true:

- "Preserve client IP addresses" is on for the target group. With TCP or TLS it is off by default if you registered your targets by IP address.
- Your visitors and your targets use the same version of IP. When an IPv6 visitor reaches an IPv4 target, or the other way round, AWS puts the load balancer's own address there.

If one of them isn't true, hopwalk takes the load balancer for the visitor and gives you its address as `STRONG`. That is usually a private one, which an allow-list for your own network would let in. In that case, and for requests through AWS PrivateLink, turn on the PROXY protocol for the target group and use [the settings for it](proxy-protocol.md).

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

If the load balancer also takes `http`, send that to another port of your app, because nothing else tells the two apart. With the PROXY protocol, the load balancer is a proxy in your settings and answers for the visitor. Write it with [`defineProxy`](../guides/write-a-proxy.md#read-the-address-with-your-own-code) then, and add `protocol: () => "https"`.
