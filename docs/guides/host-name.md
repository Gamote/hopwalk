# The host name

Some apps have more than one name, such as a site in two languages, or an app with an address for each team. They have to know which name a visitor asked for. It stands in the header `Host`, and anyone can write any name there. So list the names that are yours as [`hosts`](../reference/settings.md#hosts), and hopwalk gives you one of them as `host`, or `undefined`:

```ts
// hopwalk.ts
import { Hopwalk, proxy, specialRanges } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

const hopwalk = new Hopwalk({
  hosts: ["en.example.com", "de.example.com"],
  proxies: [proxy({ name: "nginx", trust: specialRanges.loopback, reads: { forwardedFor: 1 } })],
});
export const hopwalkFastify = fastifyAdapter(hopwalk);
```

```ts
import Fastify from "fastify";
import { hopwalkFastify } from "./hopwalk.js";

const app = Fastify();
await app.register(hopwalkFastify);

app.get("/", (request, reply) => {
  const { host } = hopwalkFastify.resolve(request);
  if (host === undefined) return reply.code(404).send("Unknown host");
  return { language: host === "de.example.com" ? "de" : "en" };
});
```

In Express, it is `hopwalkExpress.resolve(req).host`. The name says only what somebody asked for, and not who they are or which way they came. A health check often calls your app by its address and has no `host` then, so leave its route out.

If your app has a single name, write it into your code wherever you need it, such as in a link for a new password. No request can change it there.

## A name for each team

With `*.` in front, an entry takes every name with one more part, such as `design.example.com`:

```ts
import type { FastifyRequest } from "fastify";
import { hopwalkFastify } from "./hopwalk.js"; // with hosts: ["example.com", "*.example.com"]

export function teamOf(request: FastifyRequest) {
  const { host } = hopwalkFastify.resolve(request);
  return host === "example.com" ? undefined : host?.split(".")[0];
}
```

`*.example.com` takes neither `example.com` itself, which is why it has an entry of its own here, nor `a.b.example.com`. Write such an entry only for a domain where every name is yours.

## Names that you only learn while your app runs

Teams may bring a domain of their own, and you keep those in a database. Then write `"*"`, and `host` is whatever name somebody wrote. hopwalk only makes sure that it has the form of a name. Your own check is then the only protection, so look the name up before you use it for anything. Do that in a database or a `Map`, and not in a plain object, which also finds names such as `constructor`:

```ts
import Fastify from "fastify";
import { hopwalkFastify } from "./hopwalk.js"; // with hosts: ["*"]

const teams = new Map([["example.org", { title: "Design team" }]]); // your database

const app = Fastify();
await app.register(hopwalkFastify);

app.get("/", (request, reply) => {
  const { host } = hopwalkFastify.resolve(request);
  const team = host === undefined ? undefined : teams.get(host);
  if (team === undefined) return reply.code(404).send("Unknown host");
  return { title: team.title };
});
```

Never build a link from such a name, and never store a page under it, before you have found it in your own data.

## When your proxy changes `Host`

A proxy can call your app by another name than the visitor's. If you can, let it pass on the name that the visitor asked for. Then your framework and other packages see that name too, though nobody has checked it there. [Microsoft recommends this](https://learn.microsoft.com/en-us/azure/architecture/best-practices/host-name-preservation) as well. Otherwise, tell hopwalk in which header the proxy writes that name. The table says what to do for each proxy:

| Proxy                                                                                                                                                | The `Host` that reaches your app                                   | What to do                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)                                                                  | the one in `proxy_pass`                                            | write `proxy_set_header Host $host;` in nginx                                                                                                                                                      |
| [HAProxy](https://docs.haproxy.org/3.2/configuration.html#4.4-set-header)                                                                            | the visitor's, until you set another                               | nothing                                                                                                                                                                                            |
| [Traefik](https://doc.traefik.io/traefik/reference/routing-configuration/http/load-balancing/service/)                                               | the visitor's, unless you turn `passHostHeader` off                | nothing                                                                                                                                                                                            |
| [Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#https)                                                                       | the visitor's, but your app's own if Caddy calls it over `https`   | nothing, or for `https` name `x-forwarded-host`                                                                                                                                                    |
| [Apache](https://httpd.apache.org/docs/2.4/mod/mod_proxy.html#proxypreservehost)                                                                     | the one in `ProxyPass`                                             | write `ProxyPreserveHost On` in Apache, or name `x-forwarded-host`                                                                                                                                 |
| [AWS load balancer](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-load-balancer-attributes.html#host-header-preservation) | the visitor's, with the port of a listener that isn't on 80 or 443 | nothing, but such a port belongs into `hosts`                                                                                                                                                      |
| [Cloudflare](https://developers.cloudflare.com/rules/origin-rules/features/)                                                                         | the visitor's, unless a rule of yours changes it                   | nothing                                                                                                                                                                                            |
| [Azure Front Door](https://learn.microsoft.com/en-us/azure/frontdoor/origin#origin-host-header)                                                      | that of your origin, unless you leave its field empty              | nothing, because `azureFrontDoor` knows [its header](https://learn.microsoft.com/en-us/azure/frontdoor/front-door-http-headers-protocol). An empty origin host header passes the visitor's name on |

In nginx, `$host` has no port. If your visitors see one in the address bar, add it, as in `$host:8443`, or as `$host:$server_port` if nginx itself listens on that port. Don't take `$http_host` for this. nginx chooses its `server` by [the name in `$host`](https://nginx.org/en/docs/http/ngx_http_core_module.html#var_host), which can come from the request line, and a visitor can send another one in the header. They would then reach your app under a name that this `server` isn't for.

Before you empty the origin host header in Azure Front Door, add your domain to the service behind it, because [most of Azure's services refuse a name that they don't know](https://learn.microsoft.com/en-us/azure/frontdoor/origin#origin-host-header).

A header that you name goes into [`reads`](../reference/settings.md#reads), as `host`:

```ts
import { Hopwalk, proxy, specialRanges } from "hopwalk";

const hopwalk = new Hopwalk({
  hosts: ["en.example.com", "de.example.com"],
  proxies: [
    proxy({
      name: "apache",
      trust: specialRanges.loopback,
      reads: { forwardedFor: 1, host: "x-forwarded-host" },
    }),
  ],
});
```

Name only a header that this proxy writes on every request. nginx and HAProxy pass on the `X-Forwarded-Host` that a visitor sent, until you set it there. [Caddy](https://caddyserver.com/docs/caddyfile/options#trusted-proxies) and [Traefik](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/) do so for everyone whose headers you let them trust. A visitor could then choose between your names, whatever they asked your proxy for, and with `"*"` they could choose any name. Apache adds its name after one that a visitor sent. hopwalk can't tell the two apart, so whoever sends this header gets no `host`, and nobody else notices.

A proxy that you read with [`forwarded: 1`](../reference/settings.md#the-standard-forwarded-header) needs no `host`. If its entry has one, hopwalk takes the name from there.

With several proxies, the name comes from the outermost one that says it, because that one saw what the visitor asked for. If more than one adds a name to the same header, each of them needs `host`, since hopwalk counts the names. A proxy that only passes the header on must not have it, or a visitor could add the name that hopwalk then misses. If no proxy says the name, it is the `Host` that reached your app. That is also what you get for somebody who went around your proxy.

## When `host` is `undefined`

The line `host` in [`explain()`](../reference/result.md#explain) says why:

- `app.internal in Host isn't in hosts` means that a proxy put its own name there, as in the table above, or that somebody asked for a name that isn't yours.
- `hosts has example.com without the port 8443` means that your visitors see a port in the address bar. Write `example.com:8443` into `hosts`. On your own computer that is often `localhost:3000`.
- `x-forwarded-host didn't come` means that the proxy doesn't write this header. Take `host` out of its `reads`, or let the proxy write it.
- `x-forwarded-host has 1 of 2 names` means that two of your proxies have this header as `host`, and only one name arrived. If the nearer one passes the header on, take `host` out of its `reads`. If it overwrites the header, the visitor's name is lost, so let it pass the header on.
- `x-forwarded-host has 2 names, and your settings expect 1` means that the visitor sent this header as well, or that one more of your proxies adds a name. That one needs `host` in its `reads` too.

## What stays as it is

Your framework's own `request.host` or `request.hostname` doesn't change. Without a `trustProxy` or `trust proxy` setting it is the `Host` that reached your app, and nobody has checked it. If you need `X-Forwarded-Host` as it arrived, read `request.headers["x-forwarded-host"]`. hopwalk doesn't touch the headers of a request.

For another service of yours, [`headersForNextService()`](../reference/result.md#headersfornextservice) puts a name from your list into `X-Forwarded-Host`. It leaves out a name that only `"*"` let through, because nobody has checked it at that point. Add it yourself once you have. If you give it the headers of a request, `Host` stays among them [as it came](../reference/result.md#headersfornextservice).
