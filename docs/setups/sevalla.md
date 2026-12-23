# Sevalla

Every request to an app on Sevalla [passes Cloudflare and then Sevalla's own proxy](https://docs.sevalla.com/applications/http-headers), so you list both:

```sh
pnpm add @hopwalk/proxy-cloudflare @hopwalk/ranges-cloudflare
```

```ts
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "sevalla",
      trust: ["10.244.0.0/16"],
      reads: { forwardedFor: 1 },
      repeats: true,
    }),
    cloudflare({ trust: cloudflareRanges, workerZones: ["sevalla.app"] }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

`10.244.0.0/16` is the network of Sevalla's proxy, [the same in every location](https://docs.sevalla.com/applications/http-headers#trust-the-ingress-proxy). With hibernation on, the proxy adds an address of its own to `X-Forwarded-For`, and [`repeats`](../reference/settings.md#repeats) lets hopwalk pass over it. Without `repeats`, nobody has an address then.

Sevalla sends each request through a Cloudflare Worker, and hopwalk refuses a Worker whose zone it doesn't know. `sevalla.app` is the zone that Sevalla gives as an example. If you see the anomaly [`FOREIGN_WORKER`](../reference/codes.md#foreign_worker), log the header `CF-Worker` and put its value into `workerZones`.

The address is `WEAK`, because all Cloudflare customers share its addresses, and the zone in front of your app isn't yours. According to Sevalla, apps of other customers can't connect to yours. Your own services can, when you give them an internal connection. They come from the same network, so hopwalk believes the headers that they send. If you open a [TCP proxy](https://docs.sevalla.com/applications/networking#tcp-proxies) as well, give it a port of its own, because nobody writes these headers there.

[`request.protocol`](../guides/http-or-https.md) is right without another setting, since `cloudflare` knows its header. Sevalla's [health checks](https://docs.sevalla.com/applications/processes#health-checks) are off by default. When you turn them on, [leave out their path](../guides/README.md#health-checks) wherever you need an address.

These settings follow Sevalla's documentation, and haven't been tried on Sevalla itself. So [send a made-up address](another-proxy.md#send-a-made-up-address) once, with hibernation on if you use it. [Keep Cloudflare's list up to date](../guides/keep-a-list-up-to-date.md) as well.
