---
"hopwalk": minor
"@hopwalk/adapter-aws-lambda": minor
"@hopwalk/adapter-express": minor
"@hopwalk/adapter-fastify": minor
"@hopwalk/adapter-node": minor
"@hopwalk/proxy-aws-alb": minor
"@hopwalk/proxy-cloudflare": minor
---

Fixed a wrong address. You are affected if a proxy with `required: false`, or with a function there, isn't the last one in `proxies`, as in `[loadBalancer, innerProxy, cloudflare]` where `innerProxy` is optional. For a request that didn't come through the optional proxy, 0.1.1 never looked at the proxies after it. `clientWith` then gave you the address of the next proxy instead of the visitor's, as fully trusted and sometimes as `STRONG`. A request that went around a required proxy further out was accepted too, without `REQUIRED_PROXY_NOT_TRUSTED`.

hopwalk now goes on as if the optional proxy weren't in the list. If you get no address any more for some requests, they don't come through a proxy that your settings require. Check the `trust` of the proxies after the optional one as well, because it now counts. `stoppedAt` names an optional proxy only when no later one was used, and `at.isFirst` is `true` for the proxy that the connection comes from.
