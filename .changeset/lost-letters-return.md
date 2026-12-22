---
"hopwalk": patch
---

A new warning, `INPUT_UNREADABLE`, for an adapter whose `resolve` gets something that isn't a request, such as `undefined` or `request.raw` in Fastify. Until now you got a result without a visitor and no word about it, or the advice to register the adapter earlier, which couldn't help.
