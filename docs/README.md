# Documentation

If you are new to hopwalk, read these three in order:

1. [Getting started](getting-started.md) sets up a small app, sends it a made-up address and shows what happens.
2. [Choose your setup](setups/README.md) has the settings for your own proxies, from nginx to Cloudflare.
3. [How it works](how-it-works.md) explains why you can trust the address, and what `WEAK` and `STRONG` mean.

[Comparison](comparison.md) puts hopwalk beside Fastify, Express, Koa, h3 and packages such as `request-ip`. It shows what each of them does with a made-up address, what it tells you and what it can read. [Known attacks](known-attacks.md) lists published ways to fake an address, and what hopwalk does about each.

## Frameworks

Connect hopwalk to what your app is built with:

- A server or an API: [Fastify](frameworks/fastify.md), [Express](frameworks/express.md), [Hono](frameworks/hono.md), [Koa](frameworks/koa.md), [NestJS](frameworks/nestjs.md), [Elysia](frameworks/elysia.md), [h3 and Nitro](frameworks/h3-and-nitro.md)
- A website: [Next.js](frameworks/nextjs.md), [Nuxt](frameworks/nuxt.md), [SvelteKit](frameworks/sveltekit.md), [Astro](frameworks/astro.md), [React Router](frameworks/react-router.md), [TanStack Start](frameworks/tanstack-start.md), [SolidStart](frameworks/solidstart.md)
- GraphQL or tRPC: [GraphQL](frameworks/graphql.md), [tRPC](frameworks/trpc.md)
- Live connections: [`ws`](frameworks/ws.md), [Socket.IO](frameworks/socket-io.md)
- Without a framework: [Node](frameworks/node.md), [Bun](frameworks/bun.md), [Deno](frameworks/deno.md)
- [Another framework](frameworks/another-framework.md)

## Setups

Copy the settings for what stands in front of your app:

- Your own proxy: [nginx](setups/nginx.md), [Caddy](setups/caddy.md), [Traefik](setups/traefik.md), [HAProxy](setups/haproxy.md), [Kubernetes](setups/kubernetes.md)
- A load balancer: [AWS](setups/aws-load-balancer.md), [Google Cloud](setups/google-cloud.md), [one that sends the PROXY protocol](setups/proxy-protocol.md)
- A CDN: [Cloudflare](setups/cloudflare.md), [CloudFront](setups/cloudfront.md), [Azure Front Door](setups/azure-front-door.md), [Fastly](setups/fastly.md)
- A platform that runs your code: [AWS Lambda](setups/aws-lambda.md), [Azure App Service](setups/azure-app-service.md), [Clever Cloud](setups/clever-cloud.md), [Netlify](setups/netlify.md), [Sevalla](setups/sevalla.md), [Vercel](setups/vercel.md), [Cloudflare Workers](setups/cloudflare-workers.md)
- [Several ways to your app](setups/several-ways.md), [another load balancer, host or CDN](setups/another-proxy.md), or [no proxy at all](setups/README.md#no-proxy)

## Guides

- [Switch to hopwalk](guides/switch-to-hopwalk.md): from `trustProxy`, `trust proxy` or a package such as `request-ip`
- [Limit requests](guides/limit-requests.md): count each visitor, also over IPv6
- [Allow or block addresses](guides/allow-or-block-addresses.md): let only some addresses in, or keep some out
- [Log addresses](guides/log-addresses.md): what to log, and how to keep less of an address
- [Give other tools the address](guides/give-other-tools-the-address.md): for Sentry, OpenTelemetry, a logger or a login package
- [http or https](guides/http-or-https.md): find out what the visitor used
- [The host name](guides/host-name.md): find out which of your app's names they asked for
- [Share the address in your app](guides/share-the-address.md): use it in several files, or put it on the request
- [Call another service](guides/call-another-service.md): tell an API of yours who the visitor is
- [Keep a CDN's list up to date](guides/keep-a-list-up-to-date.md): with a new version of the package, or while your app runs
- [Testing](guides/testing.md): send your app requests that look like the ones from your proxy
- [Troubleshooting](guides/troubleshooting.md): find out why an address is missing or wrong
- [Write a proxy](guides/write-a-proxy.md): check a secret or a certificate, or read the address with your own code

## API reference

- [Settings](reference/settings.md): every function and option that describes your proxies
- [Result](reference/result.md): everything that hopwalk tells you about a request
- [Codes](reference/codes.md): what the codes in a log or an error mean

If you know the name of a function, look it up in [the list of all functions](reference/README.md).

## Packages

Install `hopwalk` in every app, and add the packages that your setup needs. The guides give you the command wherever you need another one.

| Package                                                                   | What it's for                                   |
| ------------------------------------------------------------------------- | ----------------------------------------------- |
| [`hopwalk`](../packages/hopwalk)                                          | The core                                        |
| [`@hopwalk/adapter-fastify`](../packages/adapter-fastify)                 | Fastify                                         |
| [`@hopwalk/adapter-express`](../packages/adapter-express)                 | Express                                         |
| [`@hopwalk/adapter-hono`](../packages/adapter-hono)                       | Hono, on Node, Bun and Deno                     |
| [`@hopwalk/adapter-koa`](../packages/adapter-koa)                         | Koa                                             |
| [`@hopwalk/adapter-node`](../packages/adapter-node)                       | Node's own server, and other frameworks on Node |
| [`@hopwalk/adapter-aws-lambda`](../packages/adapter-aws-lambda)           | AWS Lambda                                      |
| [`@hopwalk/proxy-aws-alb`](../packages/proxy-aws-alb)                     | AWS's Application Load Balancer                 |
| [`@hopwalk/proxy-azure-front-door`](../packages/proxy-azure-front-door)   | Azure Front Door                                |
| [`@hopwalk/proxy-cloudflare`](../packages/proxy-cloudflare)               | Cloudflare                                      |
| [`@hopwalk/ranges-aws-cloudfront`](../packages/ranges-aws-cloudfront)     | CloudFront's list of addresses                  |
| [`@hopwalk/ranges-azure-front-door`](../packages/ranges-azure-front-door) | Azure Front Door's list of addresses            |
| [`@hopwalk/ranges-cloudflare`](../packages/ranges-cloudflare)             | Cloudflare's list of addresses                  |
| [`@hopwalk/ranges-fastly`](../packages/ranges-fastly)                     | Fastly's list of addresses                      |
