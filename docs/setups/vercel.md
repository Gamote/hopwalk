# Vercel

```ts
import { Assurance, ConnectionKind, exclusiveConnection, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "vercel",
      trust: exclusiveConnection("Vercel runs this function"),
      reads: { forwardedFor: 1 },
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});

export function GET(request: Request) {
  const { visitor } = hopwalk.resolve({
    connection: { kind: ConnectionKind.PLATFORM, name: "vercel" },
    headers: request.headers,
  });
  return new Response(visitor?.ip ?? "unknown");
}
```

Vercel [overwrites `X-Forwarded-For`](https://vercel.com/docs/headers/request-headers#x-forwarded-for), so a visitor can't fake it. The address is `WEAK`, as on every platform that calls your code. If you put your own proxy in front of Vercel, you get the address of that proxy.
