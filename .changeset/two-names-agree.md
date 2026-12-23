---
"@hopwalk/adapter-express": patch
"@hopwalk/adapter-fastify": patch
"@hopwalk/adapter-hono": patch
"@hopwalk/adapter-koa": patch
"@hopwalk/adapter-node": patch
---

For a request over HTTP/2, `headers.get("host")` in a check of yours now gives the name of the site that the visitor asked for. It was `null` in Node and in Deno. When a visitor sends two different names, you get both, separated by a comma.
