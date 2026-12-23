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

A request that came through somebody else's Front Door gives no address, and `result.stoppedAt.reason` is `OTHER_PROFILE`. If you see that for all your visitors, your settings have the wrong ID.

A move from Front Door (classic) [gives you a new ID](https://learn.microsoft.com/en-us/azure/frontdoor/tier-migration#front-door-id-changes-after-migration). The new profile shows it as soon as Azure has prepared the move. Allow both with a list before you commit the move, as in `profileId: [oldId, newId]`, because requests carry the new ID from then on. Take the old one out when no request comes through the old profile any more.

The address is `WEAK`, because the addresses are shared and the ID is no secret. So don't check the ID with `credential` either. The address would then be `STRONG`, also for a stranger who knows the ID.

In any case, let your firewall accept traffic only from Front Door and from Azure's own infrastructure. [Microsoft's guide](https://learn.microsoft.com/en-us/azure/frontdoor/origin-security#ip-address-filtering) shows how, with a service tag that Azure keeps current.

`azureFrontDoorRanges` is a copy of the list behind that service tag, `AzureFrontDoor.Backend`, for Azure's public cloud. Requests from a range that Microsoft added later are refused, so [keep the list up to date](../guides/keep-a-list-up-to-date.md).

Front Door also sends a header called `X-Azure-ClientIP`. Don't read it in your own code, because [a visitor can overwrite it](https://learn.microsoft.com/en-us/azure/frontdoor/front-door-http-headers-protocol#from-the-front-door-to-the-backend).

## Make Front Door's address `STRONG`

An allow-list needs a `STRONG` address. For that, let Front Door send a secret that only you know. Make a rule for all your routes with the action [Modify request header](https://learn.microsoft.com/en-us/azure/frontdoor/front-door-rules-engine-actions?pivots=front-door-standard-premium#ModifyRequestHeader), and choose "Overwrite", so that a visitor can't send the header themselves. Your app then checks the secret as well:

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

With the Premium tier there is another way. Front Door can reach your app through [Private Link](https://learn.microsoft.com/en-us/azure/frontdoor/private-link), so the app needs no public address. When it goes to a Private Link service of your own, the requests come from [the subnet that you chose for that service](https://learn.microsoft.com/en-us/azure/private-link/private-link-service-overview). If nothing else is in this subnet, and only your Front Door has an approved connection to the service, trust the subnet instead of the list, as in `ipRanges(["10.40.0.0/28"], { exclusive: "only our Front Door has an approved connection" })`, and the address is `STRONG` without a secret.

## Another proxy in between

A load balancer or an ingress between Front Door and your app goes first in `proxies`, and `azureFrontDoor` second. The page on Cloudflare has [an example with a load balancer](cloudflare.md#cloudflare-in-front-of-a-load-balancer), and the one on Kubernetes tells [what an ingress has to do](kubernetes.md#a-proxy-in-front-of-the-ingress).

## Health checks

Front Door [checks your app from each of its locations](https://learn.microsoft.com/en-us/azure/frontdoor/health-probes), so there can be many of these requests. When Front Door connects straight to your app, hopwalk recognizes them by their `User-Agent`, as long as they carry no address. Microsoft doesn't say whether they do. With another proxy in between hopwalk can't recognize them, and then the warning [`MOST_REQUESTS_WITHOUT_ADDRESS`](../guides/troubleshooting.md#i-see-a-warning) can come because of them. So [leave their route out](../guides/README.md#health-checks) wherever your app asks for the address.
