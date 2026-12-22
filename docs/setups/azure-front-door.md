# Azure Front Door

```sh
pnpm add @hopwalk/proxy-azure-front-door @hopwalk/ranges-azure-front-door
```

```ts
import { Assurance, Hopwalk } from "hopwalk";
import { azureFrontDoor } from "@hopwalk/proxy-azure-front-door";
import { azureFrontDoorRanges } from "@hopwalk/ranges-azure-front-door";

const hopwalk = new Hopwalk({
  proxies: [
    azureFrontDoor({
      trust: azureFrontDoorRanges,
      profileId: "a0a0a0a0-bbbb-cccc-dddd-e1e1e1e1e1e1", // an example: put your own ID here
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

Front Door [adds the visitor's address](https://learn.microsoft.com/en-us/azure/frontdoor/front-door-http-headers-protocol#from-the-front-door-to-the-backend) to `X-Forwarded-For`. All its customers connect to your app from the same addresses, so Microsoft tells you to [check the ID of your profile as well](https://learn.microsoft.com/en-us/azure/frontdoor/origin-security#front-door-identifier). You find it in the Azure portal, as "Front Door ID" on the overview page of your profile. Front Door sends it with every request, and hopwalk compares it with your `profileId`.

A request that came through somebody else's Front Door gives no address, and `result.stoppedAt.reason` is `OTHER_PROFILE`. If you see that for all your visitors, your settings have the wrong ID. After a move from Front Door (classic), for example, [your ID is a new one](https://learn.microsoft.com/en-us/azure/frontdoor/tier-migration#front-door-id-changes-after-migration).

The address is `WEAK`, because the addresses are shared and the ID is no secret. In any case, let your firewall accept traffic only from Front Door. [Microsoft's guide](https://learn.microsoft.com/en-us/azure/frontdoor/origin-security#ip-address-filtering) shows how, with a service tag that Azure keeps current.

`azureFrontDoorRanges` is a copy of the list behind that service tag, `AzureFrontDoor.Backend`, for Azure's public cloud. Requests from a range that Microsoft added later are refused, so [keep the list up to date](../guides/keep-a-list-up-to-date.md).

Front Door also sends a header called `X-Azure-ClientIP`. Don't read it in your own code, because [a visitor can overwrite it](https://learn.microsoft.com/en-us/azure/frontdoor/front-door-http-headers-protocol#from-the-front-door-to-the-backend).

## Make Front Door's address `STRONG`

An allow-list needs a `STRONG` address. For that, let Front Door send a secret that only you know. Make a rule for all your routes with the action [Modify request header](https://learn.microsoft.com/en-us/azure/frontdoor/front-door-rules-engine-actions#modify-request-header), and choose "Overwrite", so that a visitor can't send the header themselves. Your app then checks the secret as well:

```ts
import { createHash, timingSafeEqual } from "node:crypto";
import { credential, Hopwalk, ipRanges } from "hopwalk";
import { azureFrontDoor } from "@hopwalk/proxy-azure-front-door";
import { azureFrontDoorRanges } from "@hopwalk/ranges-azure-front-door";

const secret = process.env.FRONT_DOOR_SECRET;
if (!secret) throw new Error("FRONT_DOOR_SECRET is missing");

const hash = (text: string) => createHash("sha256").update(text).digest();
const expected = hash(secret);

const hopwalk = new Hopwalk({
  proxies: [
    azureFrontDoor({
      trust: [
        ipRanges(azureFrontDoorRanges),
        credential("front-door-secret", (input) =>
          timingSafeEqual(hash(input.headers.get("x-front-door-secret") ?? ""), expected),
        ),
      ],
      profileId: "a0a0a0a0-bbbb-cccc-dddd-e1e1e1e1e1e1",
    }),
  ],
});
```

`openssl rand -hex 32` makes such a secret. Your app gets it as an environment variable, and [Check a secret](../guides/write-a-proxy.md#check-a-secret) explains the comparison.

With the Premium tier there is another way. Front Door can reach your app through [Private Link](https://learn.microsoft.com/en-us/azure/frontdoor/private-link), so the app needs no public address. When it goes to a Private Link service of your own, the requests come from [the subnet that you chose for that service](https://learn.microsoft.com/en-us/azure/private-link/private-link-service-overview). If nothing else is in this subnet, trust it instead of the list, as in `ipRanges(["10.40.0.0/28"], { exclusive: "only our Front Door has an approved connection" })`, and the address is `STRONG` without a secret.
