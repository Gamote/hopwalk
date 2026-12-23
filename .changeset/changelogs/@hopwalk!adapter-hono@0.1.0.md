## 0.1.0

### Minor Changes

- hopwalk has an adapter for Hono now, on Node, Bun and Deno. `app.use(honoAdapter(hopwalk))` connects it, and `resolve(c)` gives a route the visitor. `allowOnly` and `allowAllExcept` are middlewares for lists of addresses. [The page on Hono](https://github.com/Gamote/hopwalk/blob/main/docs/frameworks/hono.md) shows a complete app.

### Patch Changes

- For a request over HTTP/2, `headers.get("host")` in a check of yours now gives the name of the site that the visitor asked for. It was `null` in Node and in Deno. When a visitor sends two different names, you get both, separated by a comma.

- Updated dependencies:
  - @hopwalk/adapter-node@0.2.0
  - hopwalk@0.2.0
