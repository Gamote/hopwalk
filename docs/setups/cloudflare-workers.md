# Cloudflare Workers

When your app itself runs on Workers, Cloudflare is the platform, and the address is `WEAK`:

```ts
import { Assurance, ConnectionKind, exclusiveConnection, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "cloudflare",
      trust: exclusiveConnection("Cloudflare runs this Worker"),
      reads: { header: "cf-connecting-ip" },
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});

export default {
  fetch(request: Request) {
    const { visitor } = hopwalk.resolve({
      connection: { kind: ConnectionKind.PLATFORM, name: "cloudflare-workers" },
      headers: request.headers,
    });
    return new Response(visitor?.ip ?? "unknown");
  },
};
```
