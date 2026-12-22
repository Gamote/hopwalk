---
"hopwalk": patch
---

Two errors in `trust` now say what to write. For `trust: ["loopback"]`, a name from Express and Fastify, it is `specialRanges.loopback`. For several ranges in one text, as in `"10.0.0.0/8,172.16.0.0/12"`, it is a text for each range.
