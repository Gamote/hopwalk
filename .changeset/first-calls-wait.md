---
"hopwalk": patch
"@hopwalk/adapter-express": patch
"@hopwalk/adapter-fastify": patch
---

The warnings about Express's `trust proxy` no longer get lost when the first request opens a WebSocket. Express never sees that request, so hopwalk now asks again with the next one. In Fastify, the warnings about `trustProxy` no longer get lost when an app that doesn't register the adapter asks it first. If you write an adapter, `trustsEveryProxy` and `countsProxies` may return `undefined` for a request that can't tell.

`ADAPTER_REGISTERED_LATE` now also says when you can ignore it for a WebSocket.
