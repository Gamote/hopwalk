# http or https

When your proxy takes care of `https`, your app itself sees plain `http`. A session package then sends no secure cookie, for example, and nobody can log in. With the adapters for Fastify, Express and Koa, `request.protocol` says what the visitor used. You only name the header in which your proxy writes it, as `protocol`:

```ts
import Fastify from "fastify";
import { Hopwalk, proxy, specialRanges } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "nginx",
      trust: specialRanges.loopback,
      reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
    }),
  ],
});

const app = Fastify();
await app.register(fastifyAdapter(hopwalk));

app.addHook("onRequest", async (request, reply) => {
  if (request.routeOptions.url === "/health") return;
  if (request.protocol === "http") return reply.redirect(`https://shop.example.com${request.url}`);
});
```

`awsAlb`, `azureFrontDoor` and `cloudflare` know their header, so with them you write nothing. nginx and HAProxy write it only [when you tell them to](#pass-on-https). Packages that ask for `request.protocol`, such as [`@fastify/session`](https://github.com/fastify/session) and [`express-session`](https://github.com/expressjs/session), get the right answer without a setting of their own. In Express, `req.secure` is right as well. In Koa it is `ctx.protocol` and `ctx.secure`, and [`koa-session`](https://github.com/koajs/session) needs no setting for it either. Hono has no such property, so ask `hopwalkHono.resolve(c).protocol` there.

The answer comes from the proxy that the visitor connected to. For someone who went around it, it comes from the connection to your app. When hopwalk doesn't know, `request.protocol` stays what your framework says, or what your app put there before. If the header is missing, or a second proxy has overwritten it, the warning [`PROTOCOL_MISSING`](troubleshooting.md#i-see-a-warning) tells you which proxy to change. A Network Load Balancer on AWS that has the certificate writes no header at all, so there [you say it yourself](../setups/aws-load-balancer.md#network-load-balancer).

A group of routes can have an adapter of its own, for example because visitors reach it through another proxy. In Fastify, `request.protocol` is that adapter's answer in the plugin with those routes. Express and Koa don't tell which router asks, so there it is the answer of the first adapter that the request passed. Ask the other one with `resolve(req).protocol`.

If a CDN connects straight to your app, keep its address list [up to date](keep-a-list-up-to-date.md) before you add such a redirect. hopwalk can't tell a request from a range that the list doesn't have from one that went around the CDN. It then goes by the connection to your app, and when that is `http`, the redirect sends the visitor in a circle.

Leave the route of your health check out of the redirect. A load balancer often calls it over `http`, and one on AWS [counts only the status 200 as healthy](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/target-group-health-checks.html), unless you change that.

Write the address of your app in its code, as in this example, and don't take it from the request. The visitor writes the host, so a link for a new password that is built from it [can lead somewhere else](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html). If your app has several names, let hopwalk [check which one it is](host-name.md).

## Pass on `https`

If your visitors use `https`, let the proxy write that down as well. Then name the header in your settings, as in `reads: { forwardedFor: 1, protocol: "x-forwarded-proto" }`, and `request.protocol` is right:

| Proxy                                                                                  | What to set                                                           | Behind another proxy that has the certificate                                                                |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)    | `proxy_set_header X-Forwarded-Proto $scheme;`                         | leave that line out                                                                                          |
| [HAProxy](https://docs.haproxy.org/3.2/configuration.html#4.4-set-header)              | `http-request set-header X-Forwarded-Proto %[ssl_fc,iif(https,http)]` | leave that line out                                                                                          |
| [Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#defaults)      | nothing                                                               | [`trusted_proxies`](https://caddyserver.com/docs/caddyfile/options#trusted-proxies)                          |
| [Traefik](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/) | nothing                                                               | [`forwardedHeaders.trustedIPs`](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/) |

Without that line, nginx and HAProxy pass on what the visitor wrote, so visitors can choose the protocol of their own request. For everyone else there is no header, and hopwalk warns with [`PROTOCOL_MISSING`](troubleshooting.md#i-see-a-warning).

A proxy that you read with [`forwarded: 1`](../reference/settings.md#the-standard-forwarded-header) needs no `protocol`, because the same header says it.

When another proxy stands in front, it is the one that visitors connect to. So write `protocol` in its entry and not in this one, and let this proxy pass the header on, as the last column says. `awsAlb`, `azureFrontDoor` and `cloudflare` have `protocol` built in.
