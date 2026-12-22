# React Router

This page is for [React Router as a framework](https://reactrouter.com/start/modes), on an Express server of your own. Tried with React Router 8 and 7. If a platform such as Vercel runs your app, start with [its page](../setups/README.md) instead.

A page in React Router gets only the headers of a request, and nothing there says who connected. Express knows it. So start from [the makers' template](https://github.com/remix-run/react-router-templates/tree/main/node-custom-server) with a server of its own, and let the adapter for Express do the work:

```sh
pnpm add hopwalk @hopwalk/adapter-express
```

Your settings get a file of their own. The example is for a load balancer that has the certificate. [Choose your setup](../setups/README.md) has the settings for yours:

```ts
// app/hopwalk.server.ts
import { expressAdapter } from "@hopwalk/adapter-express";
import { Hopwalk, ipRanges, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "load-balancer",
      trust: ipRanges(["10.10.0.0/16"], {
        exclusive: "the firewall lets only the load balancer in",
      }),
      reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
      edge: true,
    }),
  ],
});
export const hopwalkExpress = expressAdapter(hopwalk);
```

Keep `.server` [in the name](https://reactrouter.com/api/framework-conventions/server-modules), so that your settings never reach a browser. A second file is the place where your routes find the result:

```ts
// app/context.ts
import type { ClientAddress } from "hopwalk";
import { createContext } from "react-router";

export const clientContext = createContext<ClientAddress>();
```

In `server/app.ts` of the template, the adapter comes first, and `getLoadContext` hands the result over:

```ts
// server/app.ts
import { createRequestHandler } from "@react-router/express";
import express from "express";
import { RouterContextProvider } from "react-router";
import { clientContext } from "../app/context";
import { hopwalkExpress } from "../app/hopwalk.server";

export const app = express();
app.use(hopwalkExpress);

app.use(
  createRequestHandler({
    build: () => import("virtual:react-router/server-build"),
    getLoadContext(req) {
      const context = new RouterContextProvider();
      context.set(clientContext, hopwalkExpress.resolve(req));
      return context;
    },
  }),
);
```

A route reads it from there:

```tsx
// app/routes/home.tsx
import { clientContext } from "../context";
import type { Route } from "./+types/home";

export function loader({ context }: Route.LoaderArgs) {
  return { ip: context.get(clientContext).visitor?.ip ?? "unknown" };
}

export default function Home({ loaderData }: Route.ComponentProps) {
  return <p>{loaderData.ip}</p>;
}
```

An `action` and a [middleware](https://reactrouter.com/how-to/middleware) get the same `context`. A page that you [make while building](https://reactrouter.com/how-to/pre-rendering) is the same for everyone. If it asks for the visitor, the build fails.

With `protocol` in `reads`, forms work behind a proxy with the certificate. Without it, React Router takes such a request for `http` and answers every form with a 400. [http or https](../guides/http-or-https.md) shows what your proxy has to send.

## Let only some addresses in

Write [the list of addresses](../guides/allow-or-block-addresses.md) as a middleware of React Router, in a file of its own:

```ts
// app/office.server.ts
import { Assurance, ipRanges } from "hopwalk";
import type { MiddlewareFunction } from "react-router";
import { clientContext } from "./context";

const office = ipRanges(["198.51.100.0/24"]);

export const officeOnly: MiddlewareFunction<Response> = ({ context }) => {
  const result = context.get(clientContext);
  const visitor = result.clientWith({ minimumAssurance: Assurance.STRONG });
  if (visitor === undefined || !office.has(visitor.ip)) {
    console.warn(result.logFields());
    throw new Response("Forbidden", { status: 403 });
  }
};
```

The route that you want to protect names it:

```tsx
// app/routes/admin.tsx
import { Outlet } from "react-router";
import { officeOnly } from "../office.server";
import type { Route } from "./+types/admin";

export const middleware: Route.MiddlewareFunction[] = [officeOnly];

export function loader() {
  return { secret: "only for the office" };
}

export default function Admin({ loaderData }: Route.ComponentProps) {
  return (
    <>
      <p>{loaderData.secret}</p>
      <Outlet />
    </>
  );
}
```

It covers the routes inside this one as well, with their data and their actions.

On React Router 7, switch middlewares on first, with `future: { v8_middleware: true }` in `react-router.config.ts`. Without it, React Router 7 ignores the list, says nothing, and lets everyone in.

Three things to know:

- A list on a path in Express, such as `app.use("/admin", ...)`, isn't enough here. React Router gives out the data of that page under `/admin.data` as well.
- What you write into a component is public, because it is in a JavaScript file that everyone can load. Only what a `loader` or an `action` returns stays behind the list.
- To cover all pages, put `middleware` into `app/root.tsx`. The files of your app stay open, because the template's server sends them before.

## Without a server of your own

`react-router-serve` gives your app only the headers, so your proxy has to prove itself with a secret. [The page on Astro](astro.md) has the file for it, and in React Router it is `resolveRequest(request).visitor`, in a `loader`, an `action` or a middleware. Behind a proxy with the certificate, forms still end with a 400 there, so an app with forms needs the server.

## Where to go next

- [Limit requests](../guides/limit-requests.md) counts a visitor's requests with a middleware of Express, right after the adapter.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
- [Call another service](../guides/call-another-service.md) passes the visitor's address on.
- [Testing](../guides/testing.md) shows how to send your app requests like the ones from your proxy.
