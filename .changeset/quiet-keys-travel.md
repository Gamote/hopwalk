---
"hopwalk": patch
---

`secretHeader("x-nginx-secret", process.env.NGINX_SECRET)` trusts a proxy by a secret that it sends in a header, so that you don't write the check yourself. When the secret is missing, nobody who comes through that proxy gets an address, and you get the new warning `SECRET_MISSING`. A secret with fewer than 12 characters works, with the new warning `SECRET_TOO_SHORT`. While you change the secret, give it the new one and the old one as a list. [Check a secret](https://github.com/Gamote/hopwalk/blob/main/docs/guides/write-a-proxy.md#check-a-secret) shows how to use it.
