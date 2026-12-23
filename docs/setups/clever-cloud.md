# Clever Cloud

Clever Cloud gives your app the addresses of its load balancers in [the variable `CC_REVERSE_PROXY_IPS`](https://www.clever.cloud/developers/doc/manage/environment-variables/reference/), separated by commas:

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "clever-cloud",
      trust: (process.env.CC_REVERSE_PROXY_IPS ?? "").split(",").filter(Boolean),
      reads: { forwardedFor: 1 },
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

The load balancer [adds the visitor's address at the end](https://www.clever.cloud/developers/doc/network/load-balancers/#get-the-address-of-the-client) of `X-Forwarded-For`. What comes before it is what the visitor sent, and hopwalk doesn't read that. The address is `WEAK`, because the load balancers have public addresses that you share with other customers. A [TCP redirection](https://www.clever.cloud/developers/doc/manage/tcp-redirections/) comes from them too, and nobody writes the header there. It leads to port 4040 of your app, so don't let your web server listen on that one.

On your own computer the variable is missing, and the app doesn't start. [Leave the proxies out](../getting-started.md#4-write-your-own-settings) there.

Your app reads the variable when it starts, and Clever Cloud doesn't say whether it restarts your app when an address changes. If your visitors suddenly have no address, which the warning [`MOST_REQUESTS_WITHOUT_ADDRESS`](../guides/troubleshooting.md#i-see-a-warning) tells you, restart it.

Before a new version goes live, Clever Cloud [calls the paths that you chose](https://www.clever.cloud/developers/doc/manage/healthcheck/), or `/` if you chose none. These requests have no visitor, so don't answer them with an error for that reason.

These settings follow Clever Cloud's documentation, and haven't been tried on Clever Cloud itself. So [send a made-up address](another-proxy.md#send-a-made-up-address) once.

## `http` or `https`

Don't read `X-Forwarded-Proto` here. The load balancer [passes on the one that a visitor sends](https://www.clever.cloud/developers/doc/network/load-balancers/#get-the-protocol). As long as "Force HTTPS" is on, which is the default, every visitor uses `https` and your app needs no redirect.

If you turned it off, or a package asks for [`request.protocol`](../guides/http-or-https.md), take the protocol from the last part of the header `Forwarded`, which the load balancer always adds:

```ts
import { Assurance, defineProxy, Hopwalk } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    defineProxy({
      name: "clever-cloud",
      trust: (process.env.CC_REVERSE_PROXY_IPS ?? "").split(",").filter(Boolean),
      reads: { forwardedFor: 1, values: ["forwarded"] },
      edge: true,
      read: (at) => at.forwardedFor(1),
      protocol: (at) => {
        const last = at.value("forwarded")?.split(",").at(-1) ?? "";
        return /(?:^|;)\s*proto=(https?)\s*(?:;|$)/i.exec(last)?.[1];
      },
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

## With Varnish

If you turned on [Varnish](https://www.clever.cloud/developers/doc/manage/request-flow/varnish/), it stands between the load balancer and your app, and connects from `127.0.0.1`. Put it first in the list:

```ts
import { Assurance, Hopwalk, proxy, specialRanges } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({ name: "varnish", trust: specialRanges.loopback, reads: { forwardedFor: 1 } }),
    proxy({
      name: "clever-cloud",
      trust: (process.env.CC_REVERSE_PROXY_IPS ?? "").split(",").filter(Boolean),
      reads: { forwardedFor: 1 },
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

Without the first one, you get no address, and never a wrong one.
