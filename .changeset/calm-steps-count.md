---
"hopwalk": patch
"@hopwalk/adapter-express": patch
"@hopwalk/adapter-fastify": patch
---

A new warning, `FRAMEWORK_COUNTS_PROXIES`, for a number in Express's `trust proxy` or Fastify's `trustProxy`. Express then never checks who connects, and Fastify gives you your proxy's address. If you write an adapter, `createAdapter` takes `countsProxies` for it.
