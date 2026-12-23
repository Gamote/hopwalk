# Azure App Service

These settings are for an app on Linux, also in a container of your own. For Node on Windows, see [below](#node-on-windows).

```ts
import { Assurance, Hopwalk, ipRanges, proxy, specialRanges } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "app-service",
      trust: ipRanges([specialRanges.privateIpv4, specialRanges.linkLocal]),
      reads: { header: "client-ip" },
      allowPort: true,
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

App Service [overwrites `Client-IP`](https://github.com/Azure/app-service-linux-docs/blob/master/Things_You_Should_Know/headers.md) on every request, so a visitor can't fake it. Microsoft doesn't say what the header looks like. A user [saw a port after the address](https://learn.microsoft.com/en-us/answers/questions/819540/documentation-on-x-client-ip-http-header), and without `allowPort: true` nobody would get an address then.

Microsoft names [the private ranges](https://learn.microsoft.com/en-us/azure/app-service/configure-language-dotnetcore#detect-https-session) as the ones that App Service connects from. In Linux containers, users [see `169.254.130.1` instead](https://learn.microsoft.com/en-us/answers/questions/1155680/all-requests-to-my-app-service-linux-appear-to-ini), which `specialRanges.linkLocal` has. [Log the address](README.md#find-the-addresses-of-your-proxy) that your requests come from, and keep only the set that it belongs to. Nobody says who else can connect from there, so the address is `WEAK`.

These settings follow what Microsoft and its users write, and haven't been tried on Azure itself. So [send a made-up address](another-proxy.md#send-a-made-up-address) in `Client-IP` once, and a request over IPv6 if your app has visitors there. When a port follows an IPv6 address, hopwalk needs the brackets, as in `[2001:db8::7]:4711`.

Your app itself [sees plain `http`](https://learn.microsoft.com/en-us/azure/app-service/configure-language-nodejs#detect-https-session). App Service sends `X-Forwarded-Proto`, but Microsoft doesn't say that it overwrites a visitor's own, so `protocol` isn't in the settings. For a redirect to `https`, turn on ["HTTPS Only"](https://learn.microsoft.com/en-us/azure/app-service/configure-common#configure-general-settings) in the portal. Then you can also add `protocol: "x-forwarded-proto"` to `reads`, for [`request.protocol`](../guides/http-or-https.md): every request that reaches your app came with `https`, and the worst that a visitor can still do is to claim `http` for their own.

App Service also calls your app itself: "Always On" [asks for `/` every five minutes](https://learn.microsoft.com/en-us/azure/app-service/configure-common#configure-general-settings), and a [health check](https://learn.microsoft.com/en-us/azure/app-service/monitor-instances-health-check) for the path that you chose. Neither has a visitor, so [leave out](../guides/README.md#health-checks) the path of the health check wherever you need an address.

## Node on Windows

On Windows, App Service hands the requests to a Node app [through a named pipe](https://learn.microsoft.com/en-us/troubleshoot/azure/app-service/app-service-web-nodejs-best-practices-troubleshoot-guide). Such a connection has no address, so with the settings above there is no visitor. Tell hopwalk that App Service calls your app, here with Fastify:

```sh
pnpm add @hopwalk/adapter-fastify @hopwalk/adapter-node
```

```ts
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import { nodeInput } from "@hopwalk/adapter-node";
import { Assurance, ConnectionKind, exclusiveConnection, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "app-service",
      trust: exclusiveConnection("App Service calls this app"),
      reads: { header: "client-ip" },
      allowPort: true,
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});

const hopwalkFastify = fastifyAdapter(hopwalk, {
  input: (request) => ({
    ...nodeInput(request),
    connection: { kind: ConnectionKind.PLATFORM, name: "app-service" },
  }),
});
```

Without the `input`, the address would be `STRONG`, which is more than Microsoft promises.

## Behind Application Gateway or Front Door

`Client-IP` then has the address of what stands in front, so both proxies read `X-Forwarded-For`.

First let App Service accept [only your gateway or your Front Door](https://learn.microsoft.com/en-us/azure/app-service/app-service-ip-restrictions). Microsoft doesn't say that App Service adds the address it was called from to `X-Forwarded-For`. If it doesn't, someone who goes around the gateway can make up an address.

These are the settings for [Application Gateway](another-proxy.md#a-load-balancer-in-your-own-network):

```ts
import { Assurance, Hopwalk, ipRanges, proxy, specialRanges } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "app-service",
      trust: ipRanges([specialRanges.privateIpv4, specialRanges.linkLocal]),
      reads: { forwardedFor: 1 },
      allowPort: true,
    }),
    proxy({
      name: "application-gateway",
      trust: ["10.20.1.0/24"], // an example: put the subnet of your gateway here
      reads: { forwardedFor: 1 },
      allowPort: true,
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

With [Azure Front Door](azure-front-door.md), put `azureFrontDoor` in the place of the second one. Both follow the header that a user got from a gateway [over a private endpoint](https://learn.microsoft.com/en-us/answers/questions/1155680/all-requests-to-my-app-service-linux-appear-to-ini): the visitor's address, then the gateway's. Log `X-Forwarded-For` once, because its last entry has to be an address that the second proxy trusts. Otherwise there is no visitor.
