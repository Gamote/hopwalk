---
"@hopwalk/adapter-koa": minor
---

hopwalk has an adapter for Koa now. `app.use(koaAdapter(hopwalk))` connects it, and `resolve(ctx)` gives you the visitor. `ctx.protocol`, `ctx.secure` and secure cookies are right behind a proxy with the certificate once your settings name its header, without Koa's setting `proxy`. `allowOnly` and `allowAllExcept` are middlewares for lists of addresses. [The page on Koa](https://github.com/Gamote/hopwalk/blob/main/docs/frameworks/koa.md) shows a complete app.
