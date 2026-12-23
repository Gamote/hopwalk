---
"hopwalk": patch
---

If a proxy of yours writes a standard `Forwarded` header, such as `for=203.0.113.7`, and your settings read it with `reads: { header: "forwarded" }`, you get no address. `explain()` now says why, and leads to `reads: { forwarded: 1 }`, which reads such entries.
