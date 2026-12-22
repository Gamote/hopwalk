# @hopwalk/proxy-azure-front-door

This package tells [hopwalk](https://github.com/Gamote/hopwalk#readme) how Azure Front Door passes on the IP address of a visitor. The addresses that Front Door connects from are in a package of their own, which you install along with it:

```sh
pnpm add hopwalk @hopwalk/proxy-azure-front-door @hopwalk/ranges-azure-front-door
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

[The page on Azure Front Door](https://github.com/Gamote/hopwalk/blob/main/docs/setups/azure-front-door.md) says where to find the ID and what to check in Azure, and [Frameworks](https://github.com/Gamote/hopwalk/blob/main/docs/frameworks/README.md) shows how to connect these settings to your app.
