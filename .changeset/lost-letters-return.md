---
"hopwalk": patch
---

A new warning, `INPUT_UNREADABLE`, for a `resolve` that gets something it can't work with. For an adapter that is `undefined`, or `request.raw` in Fastify. For `hopwalk.resolve` it is a whole request, for example, a `connection.kind` that isn't one of `ConnectionKind`, or an address that isn't text. Until now you got a result without a visitor and no word about it, or the advice to register the adapter earlier, which couldn't help.
