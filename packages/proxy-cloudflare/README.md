# @hopwalk/proxy-cloudflare

This package tells [hopwalk](https://github.com/Gamote/hopwalk#readme) how Cloudflare passes on the IP address of a visitor. The addresses that Cloudflare connects from are in a package of their own, which you install along with it:

```sh
pnpm add hopwalk @hopwalk/proxy-cloudflare @hopwalk/ranges-cloudflare
```

```ts
import { Assurance, Hopwalk } from "hopwalk";
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";

const hopwalk = new Hopwalk({
  proxies: [cloudflare({ trust: cloudflareRanges })],
  minimumAssurance: Assurance.WEAK,
});
```

[The page on Cloudflare](https://github.com/Gamote/hopwalk/blob/main/docs/setups/cloudflare.md) says what to check in Cloudflare, and [Frameworks](https://github.com/Gamote/hopwalk/blob/main/docs/frameworks/README.md) shows how to connect these settings to your app.
