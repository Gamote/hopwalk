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

The proxy also has to add the visitor's address to `X-Forwarded-For`, because otherwise hopwalk reads what the visitor wrote. In nginx, [this line](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#var_proxy_add_x_forwarded_for) does it, also behind another proxy:

```nginx
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
```

A `location` that has a `proxy_set_header` of its own [ignores the ones outside it](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header). Repeat this line there, because nginx otherwise passes on what the visitor wrote.

If your visitors use `https`, let nginx [pass that on](../guides/http-or-https.md#pass-on-https) as well.

## Send a secret

Some frameworks don't tell your app who connected, such as [Next.js](../frameworks/nextjs.md). hopwalk can't check nginx by its address then. Let nginx send a secret instead, a long random text that only nginx and your app know. These three lines belong together:

```nginx
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Nginx-Secret "put your own text here";
```

The secret says that nginx sent the request, and hopwalk then believes the other two headers. If one of their lines is missing, nginx passes on what the visitor wrote, and the visitor chooses their address or protocol. So a `location` with a `proxy_set_header` of its own needs all three again.

nginx writes the secret over whatever a visitor sends under this name. `openssl rand -hex 32` makes such a text, and your app gets it as an environment variable. [Next.js](../frameworks/nextjs.md) shows the settings for a framework that hides the connection, and [Check a secret](../guides/write-a-proxy.md#check-a-secret) explains the check.

The secret arrives in your app beside the other headers. Keep it out of your log, and don't pass it on to another server, because whoever knows it can make up any address.
