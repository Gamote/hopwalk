## 0.1.0

### Minor Changes

- `host` of a result says which of your app's names a visitor asked for. List them in the settings, as in `hosts: ["example.com", "*.example.com"]`, and `host` is one of them or `undefined`. With `hosts: ["*"]` it is any name, and your app has to check it. [The host name](https://github.com/Gamote/hopwalk/blob/main/docs/guides/host-name.md) has examples for each case.

  For a proxy that changes `Host`, name the header in which it writes the visitor's, as in `reads: { forwardedFor: 1, host: "x-forwarded-host" }`. `azureFrontDoor` knows its own, and with `forwarded: 1` hopwalk takes the name from the same entry.

  `headersForNextService()` passes a name from your list on as `X-Forwarded-Host`. Without `hosts` nothing changes, and asking for `host` warns with `HOSTS_MISSING`.

- `azureFrontDoor({ trust: azureFrontDoorRanges, profileId })` describes Azure Front Door. It gives you the visitor only when the request came from Front Door's addresses and has the ID of your own profile, and it can't be written without either of them. It also knows the header for `http` or `https` and the health checks. While you move from Front Door (classic) to a profile with a new ID, `profileId` takes a list with both IDs, and you take the old one out afterwards. [The page on Azure Front Door](https://github.com/Gamote/hopwalk/blob/main/docs/setups/azure-front-door.md) shows the settings.

### Patch Changes

- Updated dependencies:
  - hopwalk@0.2.0
