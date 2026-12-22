---
"@hopwalk/adapter-hono": minor
---

hopwalk has an adapter for Hono now, on Node, Bun and Deno. `app.use(honoAdapter(hopwalk))` connects it, and `resolve(c)` gives a route the visitor. `allowOnly` and `allowAllExcept` are middlewares for lists of addresses. [The page on Hono](https://github.com/Gamote/hopwalk/blob/main/docs/frameworks/hono.md) shows a complete app.
