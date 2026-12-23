---
"hopwalk": minor
"@hopwalk/proxy-azure-front-door": minor
---

`host` of a result says which of your app's names a visitor asked for. List them in the settings, as in `hosts: ["shop.example", "*.shops.example"]`, and `host` is one of them or `undefined`. With `hosts: ["*"]` it is any name, and your app has to check it. [The host name](https://github.com/Gamote/hopwalk/blob/main/docs/guides/host-name.md) has examples for each case.

For a proxy that changes `Host`, name the header in which it writes the visitor's, as in `reads: { forwardedFor: 1, host: "x-forwarded-host" }`. `azureFrontDoor` knows its own, and with `forwarded: 1` hopwalk takes the name from the same entry.

`headersForNextService()` passes a name from your list on as `X-Forwarded-Host`. Without `hosts` nothing changes, and asking for `host` warns with `HOSTS_MISSING`.
