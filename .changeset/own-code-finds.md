---
"hopwalk": minor
"@hopwalk/adapter-aws-lambda": minor
"@hopwalk/adapter-express": minor
"@hopwalk/adapter-fastify": minor
"@hopwalk/adapter-node": minor
"@hopwalk/proxy-aws-alb": minor
"@hopwalk/proxy-cloudflare": minor
---

`at.report(text)` in the `read` of `defineProxy` takes an address that your own code found, such as the one inside the JSON that the [Lambda Web Adapter](https://github.com/Gamote/hopwalk/blob/main/docs/guides/choose-your-setup.md#with-the-lambda-web-adapter) sends. hopwalk checks it like the address of any other header.

Two mistakes with `defineProxy` now stop your app at start:

- `x-forwarded-for` in `reads.values`, with `FORWARDED_FOR_AS_SINGLE_HEADER`. Write `forwardedFor` with the number of addresses that the proxy adds instead, and read them with `at.forwardedFor` or `at.parsedForwardedFor`.
- A proxy with only `values` in front of one that reads `X-Forwarded-For`, with `HEADER_READ_BEFORE_POSITIONAL`. If the proxy adds nothing to that header, write `appendsForwardedFor: false` in its `reads`. If it does, write `forwardedFor`.
