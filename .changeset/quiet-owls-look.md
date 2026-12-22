---
"hopwalk": patch
---

A proxy with `edge: true` no longer accepts a Teredo address that is made from a private IPv4 address, such as `2001:0:4136:e378:8000:63bf:80ff:fffe`, which holds `127.0.0.1`. The same goes for `cloudflare`.
