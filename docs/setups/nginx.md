# nginx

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

| Proxy                                                                                            | What to set                                                    | Behind another proxy, also set |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------ |
| [nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#var_proxy_add_x_forwarded_for) | `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` | nothing                        |

If your visitors use `https`, let nginx [pass that on](../guides/http-or-https.md#pass-on-https) as well.
