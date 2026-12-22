# Traefik

These settings are for a proxy on the same machine as your app:

```ts
import { Hopwalk, ipRanges, proxy, specialRanges } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "traefik",
      trust: ipRanges(specialRanges.loopback, {
        exclusive: "only Traefik on this machine connects to the app",
      }),
      reads: { forwardedFor: 1 },
    }),
  ],
});
```

With `exclusive` you promise that nothing else connects from these addresses, and that makes the address `STRONG`. If you can't promise it, write `trust: specialRanges.loopback` and the address is `WEAK`.

If the proxy runs on another machine, trust the address it connects from, as in `trust: ["10.0.0.5"]`. The address is then `WEAK`, or `STRONG` with `exclusive`, just as above. For a proxy that connects through a Unix socket, write `trust: exclusiveConnection("only Traefik can open the socket")`, which gives you a `STRONG` one.

Make sure that nobody can go around the proxy: let the app listen on `127.0.0.1`, or block its port for everyone else.

The proxy also has to add the visitor's address to `X-Forwarded-For`, because otherwise hopwalk reads what the visitor wrote:

| Proxy                                                                                  | What to set | Behind another proxy, also set                                                                               |
| -------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------ |
| [Traefik](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/) | nothing     | [`forwardedHeaders.trustedIPs`](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/) |

Traefik drops the `X-Forwarded-For` that it receives, unless it comes from an address you told it to trust. That is right while visitors connect to it directly. When a CDN or another proxy stands in front, its entry is dropped too. hopwalk then finds no address for it, or reports [`CLOUDFLARE_HEADERS_DISAGREE`](../reference/codes.md#anomalies) if it is Cloudflare. So give Traefik the addresses of that proxy, and add the proxy as the second one in `proxies`.

Leave Traefik's option [`notAppendXForwardedFor`](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/) off, because with it Traefik adds no address, and you get none, or one that somebody made up if you told Traefik to trust the sender.

If your visitors use `https`, let Traefik [pass that on](../guides/http-or-https.md#pass-on-https) as well.
