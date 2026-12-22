---
"hopwalk": patch
---

A proxy with `edge: true` no longer accepts an IPv6 address that is made from a private IPv4 address (6to4), such as `2002:7f00:1::`, which holds `127.0.0.1`. The same goes for `cloudflare`.
