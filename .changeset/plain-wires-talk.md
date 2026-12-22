---
"hopwalk": minor
"@hopwalk/adapter-aws-lambda": minor
"@hopwalk/adapter-express": minor
"@hopwalk/adapter-fastify": minor
"@hopwalk/adapter-node": minor
"@hopwalk/proxy-aws-alb": minor
"@hopwalk/proxy-cloudflare": minor
---

Behind a proxy, `request.protocol` now says whether the visitor used `http` or `https`, so secure cookies and redirects work without your framework's `trustProxy`. `awsAlb` and `cloudflare` know their header. For any other proxy, name it as [`protocol` in `reads`](https://github.com/Gamote/hopwalk/blob/main/docs/guides/frameworks.md#http-or-https). A result has the same `protocol`.

[`headersForNextService()`](https://github.com/Gamote/hopwalk/blob/main/docs/reference/result.md#headersfornextservice) on a result gives you the headers for another service of yours, with the visitor's address and protocol. When you pass a whole request on, it takes out `X-Forwarded-Host`, `CF-Connecting-IP` and the like, which a visitor can make up.

What you may have to change:

- If you use `awsAlb` or `cloudflare` with the Fastify or the Express adapter, `request.protocol` was `http` for every visitor, and is now `https` for those who use it. In Express the same goes for `req.secure`. Remove what your app did to work around that. If it sends visitors from `http` to `https`, leave out the route of your health check.
- If you turned on `trustProxy` or `trust proxy` for the protocol, turn it off, because it can also let visitors choose the host. While it is on, hopwalk's answer comes first. That is `http` for a visitor from a CDN's range that your address list doesn't have, when the CDN connects straight to your app over `http`, so update the list as well.
- If your app answers `request.protocol` itself, with `decorateRequest` in Fastify, on `app.request` in Express or on each request before the adapter, hopwalk's answer comes first where it has one. A property that can't be redefined stays as it is.
- If your app made `request.protocol` writable and assigns it after the adapter, remove that line, because it now throws an error.

When a proxy should name the protocol and doesn't, reading it warns once with `PROTOCOL_MISSING`. `describeSettings()` and `explain()` have one more line about the protocol.
