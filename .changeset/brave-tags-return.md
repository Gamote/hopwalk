---
"hopwalk": patch
---

A new anomaly, `HEADER_WITHOUT_ITS_PROXY`, for a proxy with `required: false`: one of its headers came, but the request didn't come from that proxy. Many of them at once usually mean that your list of its addresses is out of date. The address in the result stays the same.
