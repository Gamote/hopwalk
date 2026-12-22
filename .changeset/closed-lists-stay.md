---
"hopwalk": minor
"@hopwalk/adapter-aws-lambda": minor
"@hopwalk/adapter-express": minor
"@hopwalk/adapter-fastify": minor
"@hopwalk/adapter-node": minor
"@hopwalk/proxy-aws-alb": minor
"@hopwalk/proxy-cloudflare": minor
---

An address that looks like that of a proxy missing from your settings is now `WEAK` instead of `STRONG`: a private one, when a public one comes before it in `X-Forwarded-For`. For an app that gets its requests from `127.0.0.1`, the address of any other machine there is enough. `clientWith({ minimumAssurance: Assurance.STRONG })` then returns nothing, so an allow-list for your own network no longer lets every visitor in because of a forgotten proxy. To see that, hopwalk now reads `X-Forwarded-For` for every private address, also when your settings name no proxy, so give `hopwalk.resolve` headers with a `get` function, as its types ask. If you ask for `STRONG` and get no address any more, add that proxy to `proxies`. If the address belongs to a server of yours that calls your API, see [A frontend server that calls your API](https://github.com/Gamote/hopwalk/blob/main/docs/guides/choose-your-setup.md#a-frontend-server-that-calls-your-api).
