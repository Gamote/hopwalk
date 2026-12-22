# Fastly

```sh
pnpm add @hopwalk/ranges-fastly
```

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { fastlyRanges } from "@hopwalk/ranges-fastly";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "fastly",
      trust: fastlyRanges,
      reads: { header: "fastly-client-ip" },
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

Fastly [keeps a `Fastly-Client-IP` that the visitor sent](https://www.fastly.com/documentation/reference/http/http-headers/Fastly-Client-IP/) unless your VCL overwrites it, so add this to `vcl_recv`:

```vcl
if (fastly.ff.visits_this_service == 0 && req.restarts == 0) {
  set req.http.Fastly-Client-IP = client.ip;
}
```

`fastlyRanges` is [the list of addresses that Fastly publishes](https://api.fastly.com/public-ip-list). All Fastly customers share them, so the address is `WEAK`. [Keep the list up to date](../guides/keep-a-list-up-to-date.md), because requests from a range that Fastly added later are refused.
