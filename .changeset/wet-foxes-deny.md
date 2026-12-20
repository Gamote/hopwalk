---
"hopwalk": patch
---

A proxy with `edge: true` no longer accepts addresses that no visitor can have: `198.18.0.0/15`, `192.0.0.0/24` and `2001:2::/48`. `specialRanges.documentation` now includes `3fff::/20`.
