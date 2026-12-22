# @hopwalk/ranges-azure-front-door

This package holds the address ranges from which Azure Front Door connects to your server, IPv4 and IPv6, as a list you can import. They are the ones that [Microsoft's own list](https://www.microsoft.com/en-us/download/details.aspx?id=56519) for its public cloud calls `AzureFrontDoor.Backend`. The package goes with [hopwalk](https://github.com/Gamote/hopwalk#readme), but doesn't need it.

```sh
pnpm add @hopwalk/ranges-azure-front-door
```

```ts
import { azureFrontDoorRanges, azureFrontDoorRangesAsOf } from "@hopwalk/ranges-azure-front-door";

console.log(`Front Door's ranges on ${azureFrontDoorRangesAsOf}:`);
for (const range of azureFrontDoorRanges) console.log(range);
```

Microsoft [changes these ranges regularly](https://learn.microsoft.com/en-us/azure/frontdoor/origin-security#ip-address-filtering), so keep this package up to date, or let your app [fetch the list while it runs](https://github.com/Gamote/hopwalk/blob/main/docs/guides/keep-a-list-up-to-date.md). hopwalk treats a request from a range that is missing here as one that didn't come through Front Door.

[The page on Azure Front Door](https://github.com/Gamote/hopwalk/blob/main/docs/setups/azure-front-door.md) shows how to use the list with hopwalk.
