---
"@hopwalk/proxy-azure-front-door": minor
---

`azureFrontDoor({ trust: azureFrontDoorRanges, profileId })` describes Azure Front Door. It gives you the visitor only when the request came from Front Door's addresses and has the ID of your own profile, and it can't be written without either of them. It also knows the header for `http` or `https` and the health checks. While you move from Front Door (classic) to a profile with a new ID, `profileId` takes a list with both IDs, and you take the old one out afterwards. [The page on Azure Front Door](https://github.com/Gamote/hopwalk/blob/main/docs/setups/azure-front-door.md) shows the settings.
