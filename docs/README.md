# Documentation

If you are new to hopwalk, read these three in order:

1. [Getting started](getting-started.md) sets up a small app, sends it a made-up address and shows what happens.
2. [Choose your setup](guides/choose-your-setup.md) has the settings for your own proxies, from nginx to Cloudflare.
3. [How it works](how-it-works.md) explains why you can trust the address, and what `WEAK` and `STRONG` mean.

## Guides

- [Choose your setup](guides/choose-your-setup.md): copy the settings for nginx, Kubernetes, AWS, Google Cloud, Cloudflare, Vercel and others
- [Frameworks](guides/frameworks.md): connect hopwalk to Fastify, Express, Node's own server or anything else
- [Use the address](guides/use-the-address.md): limit requests, let only some addresses in, and log them
- [Testing](guides/testing.md): send your app requests that look like the ones from your proxy
- [Troubleshooting](guides/troubleshooting.md): find out why an address is missing or wrong
- [Write a proxy](guides/write-a-proxy.md): check a secret, or read the address with your own code

## API reference

- [Settings](reference/settings.md): every function and option that describes your proxies
- [Result](reference/result.md): everything that hopwalk tells you about a request
- [Codes](reference/codes.md): what the codes in a log or an error mean

If you know the name of a function, look it up in [the list of all functions](reference/README.md).

## Packages

Install `hopwalk` in every app, and add the packages that your setup needs. The guides give you the command wherever you need another one.

| Package                                                               | What it's for                                                |
| --------------------------------------------------------------------- | ------------------------------------------------------------ |
| [`hopwalk`](../packages/hopwalk)                                      | The core                                                     |
| [`@hopwalk/adapter-fastify`](../packages/adapter-fastify)             | Fastify                                                      |
| [`@hopwalk/adapter-express`](../packages/adapter-express)             | Express                                                      |
| [`@hopwalk/adapter-node`](../packages/adapter-node)                   | Node's own server, and other frameworks on Node, such as Koa |
| [`@hopwalk/adapter-aws-lambda`](../packages/adapter-aws-lambda)       | AWS Lambda                                                   |
| [`@hopwalk/proxy-aws-alb`](../packages/proxy-aws-alb)                 | AWS's Application Load Balancer                              |
| [`@hopwalk/proxy-cloudflare`](../packages/proxy-cloudflare)           | Cloudflare                                                   |
| [`@hopwalk/ranges-aws-cloudfront`](../packages/ranges-aws-cloudfront) | CloudFront's list of addresses                               |
| [`@hopwalk/ranges-cloudflare`](../packages/ranges-cloudflare)         | Cloudflare's list of addresses                               |
| [`@hopwalk/ranges-fastly`](../packages/ranges-fastly)                 | Fastly's list of addresses                                   |
