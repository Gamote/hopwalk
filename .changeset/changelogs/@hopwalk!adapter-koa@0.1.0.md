## 0.1.0

### Minor Changes

- hopwalk has an adapter for Koa now. `app.use(koaAdapter(hopwalk))` connects it, and `resolve(ctx)` gives you the visitor. `ctx.protocol`, `ctx.secure` and secure cookies are right behind a proxy with the certificate once your settings name its header, without Koa's setting `proxy`. `allowOnly` and `allowAllExcept` are middlewares for lists of addresses. [The page on Koa](https://github.com/Gamote/hopwalk/blob/main/docs/frameworks/koa.md) shows a complete app.

### Patch Changes

- For a request over HTTP/2, `headers.get("host")` in a check of yours now gives the name of the site that the visitor asked for. It was `null` in Node and in Deno. When a visitor sends two different names, you get both, separated by a comma.

- Updated dependencies:
  - @hopwalk/adapter-node@0.2.0
  - hopwalk@0.2.0
