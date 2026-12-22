# SvelteKit

This page is for SvelteKit on your own server, with [`@sveltejs/adapter-node`](https://svelte.dev/docs/kit/adapter-node). Tried with SvelteKit 2 and 3.

```sh
pnpm add hopwalk @hopwalk/adapter-node
```

`handle` in `src/hooks.server.ts` sees each request first. It asks hopwalk, and puts the result where every route finds it:

```ts
// src/hooks.server.ts
import { nodeInput } from "@hopwalk/adapter-node";
import type { Handle } from "@sveltejs/kit/hooks";
import { Assurance, ConnectionKind, Hopwalk, proxy } from "hopwalk";
import { building } from "$app/env";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

export const handle: Handle = ({ event, resolve }) => {
  if (building) return resolve(event);
  const { platform } = event;
  event.locals.client = hopwalk.resolve(
    platform
      ? nodeInput(platform.req)
      : {
          // vite dev has no platform, and no proxy in front
          connection: { kind: ConnectionKind.TCP, address: event.getClientAddress() },
          headers: event.request.headers,
        },
  );
  return resolve(event);
};
```

```ts
// src/app.d.ts
import "@sveltejs/adapter-node";
import type { ClientAddress } from "hopwalk";

declare global {
  namespace App {
    interface Locals {
      client: ClientAddress;
    }
  }
}
```

```ts
// src/routes/ip/+server.ts
import { json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = ({ locals }) =>
  json({ ip: locals.client.visitor?.ip ?? "unknown" });
```

In a page it is the same: `load` functions and form actions get `locals` as well. In SvelteKit 2, `Handle` comes from `@sveltejs/kit` and `building` from `$app/environment`.

`visitor` is `undefined` when a check failed, or when hopwalk isn't as sure of the address as [`minimumAssurance`](../reference/settings.md#minimumassurance) asks for. So decide what your app does without an address.

Leave out [`ADDRESS_HEADER` and `XFF_DEPTH`](https://svelte.dev/docs/kit/adapter-node#Environment-variables-ADDRESS_HEADER-and-XFF_DEPTH). They are for SvelteKit's own `getClientAddress()`, which doesn't check who connects. hopwalk reads the address from Node's request, as the example shows.

A [prerendered](https://svelte.dev/docs/kit/page-options#prerender) page is made while building and never reaches `handle`, so it can't know a visitor.

## Let only some addresses in

[A list of addresses](../guides/allow-or-block-addresses.md) belongs into `handle` too. A path can be written in several ways, so this one doesn't compare it. It asks which folder the route is in. Put what you want to protect into a [group](https://svelte.dev/docs/kit/advanced-routing#Advanced-layouts-(group)), as in `src/routes/(office)/admin/+page.svelte`. The group doesn't change the address of the page.

```ts
// src/lib/server/office.ts
import { error, type RequestEvent } from "@sveltejs/kit";
import { Assurance, ipRanges } from "hopwalk";

const office = ipRanges(["198.51.100.0/24"]);

export function officeOnly({ locals, route }: RequestEvent) {
  if (!route.id?.includes("/(office)")) return;
  const visitor = locals.client.clientWith({ minimumAssurance: Assurance.STRONG });
  if (visitor === undefined || !office.has(visitor.ip)) {
    console.warn(locals.client.logFields());
    error(403, "Forbidden");
  }
}
```

Import it in `src/hooks.server.ts` from `./lib/server/office`, and write `officeOnly(event);` into `handle`, before its last line.

The list needs a `STRONG` address, so your settings have to say [why nobody else reaches the app](../reference/settings.md#what-trust-takes). Until then it refuses everybody.

Two things stay open:

- Prerendered pages and the files in `static/`. SvelteKit sends them without asking `handle`.
- [Remote functions](https://svelte.dev/docs/kit/remote-functions). Whoever calls one also says from which page, so the folder proves nothing. Ask for the visitor inside the function, with `getRequestEvent().locals.client`.

## Where to go next

- [Choose your setup](../setups/README.md) has the settings for what stands in front of your app.
- [Limit requests](../guides/limit-requests.md) explains the key for a rate limit, `event.locals.client.rateLimitKey()`.
- [http or https](../guides/http-or-https.md) shows what your proxy has to send, so that `protocol` in the result is right.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
