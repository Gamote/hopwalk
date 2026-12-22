---
"hopwalk": patch
"@hopwalk/adapter-express": patch
---

The warnings about Express's `trust proxy` no longer get lost when the first request opens a WebSocket. Express never sees that request, so hopwalk now asks again with the next one. If you write an adapter, `trustsEveryProxy` and `countsProxies` may return `undefined` for a request that can't tell.

`ADAPTER_REGISTERED_LATE` now also says what to do for a WebSocket.
