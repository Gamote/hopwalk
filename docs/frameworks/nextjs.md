# Next.js

This page is for Next.js on your own server, with `next start` or the [standalone output](https://nextjs.org/docs/app/api-reference/config/next-config-js/output). Tried with Next.js 15 and 16. If Vercel runs your app, use [its page](../setups/vercel.md) instead.

```sh
pnpm add hopwalk
```

Next.js gives your code the headers of a request, and nothing about who connected. hopwalk can't check your proxy by its address then, so the proxy has to prove itself in another way. In this example nginx sends [a secret](../setups/nginx.md#send-a-secret) that only nginx and your app know. The settings get a file of their own:

```ts
// lib/visitor.ts
import { timingSafeEqual } from "node:crypto";
import { ConnectionKind, credential, Hopwalk, proxy } from "hopwalk";
import { headers } from "next/headers";

const secret = Buffer.from(process.env.NGINX_SECRET ?? "");

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "nginx",
      trust: credential("nginx-secret", (input) => {
        const sent = Buffer.from(input.headers.get("x-nginx-secret") ?? "");
        return secret.length > 0 && sent.length === secret.length && timingSafeEqual(sent, secret);
      }),
      reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
      edge: true,
    }),
  ],
});

/** The result for the request that is being answered. */
export async function resolveRequest() {
  return hopwalk.resolve({
    connection: {
      kind: ConnectionKind.PLATFORM,
      name: "next",
      treatAsStrong: "nginx proves itself with a secret",
    },
    headers: await headers(),
  });
}
```

A route handler asks it like this:

```ts
// app/route.ts
import { resolveRequest } from "@/lib/visitor";

export async function GET() {
  const { visitor } = await resolveRequest();
  return Response.json({ ip: visitor?.ip ?? "unknown" });
}
```

Server components, server actions and `proxy.ts` ask in the same way. A page that asks is made anew for each request, because [`headers()`](https://nextjs.org/docs/app/api-reference/functions/headers) needs one.

`visitor` is `undefined` for everyone who comes around nginx, so decide what your route does without an address. It is `undefined` for all requests when `NGINX_SECRET` is missing where the app runs. The build doesn't need it.

The address is `STRONG`, thanks to the secret. Two lines in the settings belong to that:

- `treatAsStrong` says why hopwalk may be sure, although it can't see the connection. Without it the address is `WEAK`, and there is no `visitor`.
- `edge: true` refuses private addresses. If nginx forgets `X-Forwarded-For`, Next.js [fills in the address that connected](https://github.com/vercel/next.js/blob/v16.5.3/packages/next/src/server/base-server.ts), which is nginx's own. Every visitor would then be `127.0.0.1` and share one rate limit. Leave the line out only if your visitors have private addresses themselves, as in an office network.

## Let only some addresses in

Next.js asks [`proxy.ts`](https://nextjs.org/docs/app/api-reference/file-conventions/proxy) before it answers a path that `matcher` names, also when the page was made while building. So [a list of addresses](../guides/allow-or-block-addresses.md) belongs there:

```ts
// proxy.ts
import { Assurance, ipRanges } from "hopwalk";
import { resolveRequest } from "@/lib/visitor";

const office = ipRanges(["198.51.100.0/24"]);

export async function proxy() {
  const result = await resolveRequest();
  const visitor = result.clientWith({ minimumAssurance: Assurance.STRONG });
  if (visitor === undefined || !office.has(visitor.ip)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
}

export const config = { matcher: "/admin/:path*" };
```

Next.js doesn't log whom you refuse. `console.warn(result.logFields())` in front of the answer writes down the address, and why there was none.

In Next.js 15 the file is called `middleware.ts` and its function `middleware`, and `config` also needs `runtime: "nodejs"`.

A server action has no path of its own. It is called at the path of the page that uses it, so a second page outside `matcher` opens it to everyone. Next.js therefore [advises you](https://nextjs.org/docs/app/api-reference/file-conventions/proxy#execution-order) to check inside the action as well, and you can ask `office` there in the same way.

## Keep the secret in your app

The secret arrives with the other headers, and Next.js passes all of them on when [`rewrites`](https://nextjs.org/docs/app/api-reference/config/next-config-js/rewrites) sends a path to another server. Whoever runs that server could then make up addresses in your app. Take the header off in `proxy.ts`, with the same path in `matcher`:

```ts
import { type NextRequest, NextResponse } from "next/server";

export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete("x-nginx-secret");
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: "/partner/:path*" };
```

If your own code calls another service, send it [`headersForNextService()`](../guides/call-another-service.md) without an argument. That gives it the address and the protocol. With the headers of the request as its argument, the secret goes along.

## Without a secret

If nginx can't send one, make sure that nobody else reaches the app, and let hopwalk take your word for it. `next start` listens on every address of the machine, so write `next start -H 127.0.0.1`. The standalone server reads the environment variable `HOSTNAME` instead, as in `HOSTNAME=127.0.0.1 node server.js`.

These settings then replace the ones above. In `resolveRequest`, leave out `treatAsStrong`:

```ts
import { Assurance, exclusiveConnection, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "nginx",
      trust: exclusiveConnection("the app listens on 127.0.0.1, where only nginx connects"),
      reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
      edge: true,
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

The address is `WEAK`. Should the port ever be open, anyone who reaches it can make up an address, and hopwalk can't notice. The list above lets nobody in with such an address.

## Where to go next

- [Limit requests](../guides/limit-requests.md) explains the key for a rate limit, `(await resolveRequest()).rateLimitKey()`.
- [http or https](../guides/http-or-https.md) shows what nginx has to send, so that `protocol` in the result is right.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
- [Choose your setup](../setups/README.md) has the settings for what else stands in front of your app, such as a CDN.
