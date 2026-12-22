---
"@hopwalk/adapter-node": patch
---

`nodeInput` now takes an empty `remoteAddress` for no address. Some frameworks make up a request when your app calls its own API, as Nuxt does for `useFetch` while it renders a page, and its address is empty. If your proxy proves itself with a secret and the framework passes the headers on, you now get the visitor there. Otherwise there is still none, and the reason is `NO_CONNECTION` instead of `INTERNAL_ERROR`.
