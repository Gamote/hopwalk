# Give other tools the address

Some tools in your app look for the visitor's address themselves, such as an error tracker, a logger or a login package. hopwalk works out the address from the proxies that you name, but these tools don't ask it. Most of them take an address from a header like `X-Forwarded-For`, and often it is the first one there, which a visitor can make up. This page shows how to give each of them hopwalk's address.

| Tool                                        | What it takes by itself                                 | What to do                                                                                                                   |
| ------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Sentry                                      | an address from the headers                             | [Set the user's address](#sentry)                                                                                            |
| OpenTelemetry                               | the first address in the headers                        | [Set `client.address`](#opentelemetry)                                                                                       |
| Datadog                                     | an address from the headers                             | [Set `http.client_ip`](#datadog)                                                                                             |
| PostHog                                     | the first address in the headers, in Express and NestJS | [Set `$ip`](#posthog)                                                                                                        |
| morgan                                      | what `req.ip` says                                      | [Replace `:remote-addr`](#morgan)                                                                                            |
| pino-http, nestjs-pino                      | the connection, and all headers as they came            | [Replace what it logs of a request](#pino-http)                                                                              |
| better-auth                                 | `X-Forwarded-For`, if there is only one address in it   | [Name a header of your own](#better-auth)                                                                                    |
| Clerk, if your app passes requests on to it | an address from the headers                             | [Send it other headers](#clerk)                                                                                              |
| Arcjet                                      | an address from the headers                             | Refuse a request without a `visitor`, then give `protect` its address as [`ipSrc`](https://docs.arcjet.com/reference/nodejs) |
| nuxt-security                               | the first address in `X-Forwarded-For`                  | [Name a header of your own, in Nuxt](../frameworks/nuxt.md#limit-requests-with-nuxt-security)                                |
| a package for rate limits                   | what `request.ip` says                                  | [Give it a key](limit-requests.md)                                                                                           |

The examples import your settings from this file:

```ts
// hopwalk.ts
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import { Assurance, Hopwalk, proxy } from "hopwalk";

export const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "load-balancer",
      trust: ["10.10.0.0/16"],
      reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
export const hopwalkFastify = fastifyAdapter(hopwalk);
```

These settings are for a load balancer that connects from `10.10.0.0/16`, and [Choose your setup](../setups/README.md) has the ones for yours. `visitor` in the examples is `undefined` when a request didn't come the way your settings describe.

Many of these tools send what they collect to another company. If a part of the address is enough for you, [shorten it](log-addresses.md) before you hand it over.

## Sentry

Sentry [infers the address from the request](https://docs.sentry.io/platforms/javascript/guides/node/configuration/options/) unless `userInfo` is `false`. An address that you set yourself is always sent:

```ts
import * as Sentry from "@sentry/node";
import Fastify from "fastify";
import { hopwalkFastify } from "./hopwalk.js";

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  dataCollection: { userInfo: false, httpHeaders: { deny: ["forwarded", "-ip"] } },
});

const app = Fastify();
await app.register(hopwalkFastify);
app.addHook("onRequest", async (request) => {
  Sentry.setUser({ ip_address: hopwalkFastify.resolve(request).visitor?.ip ?? null });
});
```

In Express, call `setUser` in an `app.use` before your routes. If you set the user's ID somewhere as well, write both in one call, because each call replaces the user.

Turn the guess off with `userInfo` and not with `include: { ip: false }` of `requestDataIntegration`. That one leaves the guessed address in your traces. Sentry also stores the headers of a request as they came, with whatever a visitor wrote there. `httpHeaders` keeps out the values of those with an address.

## OpenTelemetry

The [instrumentation for HTTP](https://github.com/open-telemetry/opentelemetry-js/tree/main/experimental/packages/opentelemetry-instrumentation-http) lets you set attributes when a request arrives. That is before your framework sees the request, so ask `hopwalk` itself, with `nodeInput` from another package:

```sh
pnpm add @hopwalk/adapter-node
```

```ts
import { nodeInput } from "@hopwalk/adapter-node";
import { HttpInstrumentation } from "@opentelemetry/instrumentation-http";
import { hopwalk } from "./hopwalk.js";

export const httpInstrumentation = new HttpInstrumentation({
  startIncomingSpanHook: (request) => {
    const { visitor, connection } = hopwalk.resolve(nodeInput(request));
    return { "client.address": visitor?.ip ?? connection.ip };
  },
});
```

[`client.address`](https://opentelemetry.io/docs/specs/semconv/http/http-spans/) is meant to be the visitor behind all proxies, or whoever connected when nobody knows the visitor. That is why the example falls back to `connection.ip`. An older version of the instrumentation writes `http.client_ip` instead. If you see that name in your traces, return it as well, with the same address.

## Datadog

Datadog adds the address to a trace [when you turn that on](https://docs.datadoghq.com/tracing/trace_collection/library_config/nodejs/). A hook puts hopwalk's address in place of the one it found. It needs `nodeInput` as well:

```sh
pnpm add @hopwalk/adapter-node
```

```ts
import { nodeInput } from "@hopwalk/adapter-node";
import tracer from "dd-trace";
import { hopwalk } from "./hopwalk.js";

tracer.use("fastify", {
  hooks: {
    request: (span, request) => {
      if (span === undefined || request === undefined) return;
      const { visitor, connection } = hopwalk.resolve(nodeInput(request));
      span.setTag("http.client_ip", visitor?.ip ?? connection.ip);
    },
  },
});
```

In Express, write `"express"`. The name has to be your framework's. With `"http"` the hook isn't called in an app that uses a framework, and nothing tells you. Datadog calls the hook when the answer is finished, so a visitor who left before that has no address there.

Datadog's App and API Protection looks for an address by itself as soon as a request arrives, and the hook doesn't change that. Give it the name of a header that your proxy always overwrites, in [`DD_TRACE_CLIENT_IP_HEADER`](https://docs.datadoghq.com/tracing/trace_collection/library_config/nodejs/).

## PostHog

In Fastify, PostHog adds no address to an event by itself. Write it as the property `$ip`:

```ts
import Fastify from "fastify";
import { PostHog } from "posthog-node";
import { hopwalkFastify } from "./hopwalk.js";

const posthog = new PostHog(process.env.POSTHOG_KEY ?? "");
const app = Fastify();
await app.register(hopwalkFastify);

app.post("/reports", (request) => {
  const { visitor } = hopwalkFastify.resolve(request);
  posthog.capture({
    distinctId: "user-7",
    event: "report created",
    properties: { $ip: visitor?.ip ?? null },
  });
  return { ok: true };
});
```

In Express, `setupExpressRequestContext` adds the first address in `X-Forwarded-For` to every event. A middleware after it replaces that address in all of them:

```ts
import { expressAdapter } from "@hopwalk/adapter-express";
import express from "express";
import { PostHog, setupExpressRequestContext } from "posthog-node";
import { hopwalk } from "./hopwalk.js";

const posthog = new PostHog(process.env.POSTHOG_KEY ?? "");
const hopwalkExpress = expressAdapter(hopwalk);
const app = express();
app.use(hopwalkExpress);
setupExpressRequestContext(posthog, app);

app.use((req, _res, next) => {
  const { visitor } = hopwalkExpress.resolve(req);
  posthog.withContext({ properties: { $ip: visitor?.ip ?? null } }, next);
});
```

Write `null` when there is no visitor. With `undefined`, the address that PostHog found comes back. PostHog's part for NestJS takes the first address too, so write `$ip` into each event there, as in the example for Fastify.

## morgan

`:remote-addr` is part of morgan's ready-made formats, and it is what `req.ip` says. Define [the token](https://github.com/expressjs/morgan#creating-new-tokens) again, and every format has hopwalk's address:

```sh
pnpm add @hopwalk/adapter-express
```

```ts
import { expressAdapter } from "@hopwalk/adapter-express";
import express, { type Request } from "express";
import morgan from "morgan";
import { hopwalk } from "./hopwalk.js";

const hopwalkExpress = expressAdapter(hopwalk);
const app = express();
app.use(hopwalkExpress);

morgan.token<Request>("remote-addr", (req) => hopwalkExpress.resolve(req).visitor?.ip);
app.use(morgan("combined"));
```

A request without a visitor has a `-` there.

## pino-http

[pino-http](https://github.com/pinojs/pino-http) logs the address of the connection and every header. That includes a secret that your proxy sends. A serializer of your own replaces all of it:

```sh
pnpm add @hopwalk/adapter-express
```

```ts
import { expressAdapter } from "@hopwalk/adapter-express";
import express from "express";
import { pinoHttp } from "pino-http";
import { hopwalk } from "./hopwalk.js";

const hopwalkExpress = expressAdapter(hopwalk);
const app = express();
app.use(hopwalkExpress);

app.use(
  pinoHttp({
    serializers: {
      req: ({ id, method, url, raw }) => ({
        id,
        method,
        url,
        ...hopwalkExpress.resolve(raw).logFields(),
      }),
    },
  }),
);
```

[Log addresses](log-addresses.md) explains these fields. [nestjs-pino](https://github.com/iamolegga/nestjs-pino) takes the same `serializers` in its option `pinoHttp`. There, write `hopwalk.resolve(nodeInput(raw)).logFields()`, with `nodeInput` from `@hopwalk/adapter-node`.

## better-auth

better-auth limits how often somebody can try to log in, and stores the address with each session. It reads the address only from a header. So write hopwalk's address into a header of your own, and [name that header](https://better-auth.com/docs/concepts/rate-limit):

```ts
import { betterAuth } from "better-auth";
import { fromNodeHeaders } from "better-auth/node";
import Fastify from "fastify";
import { hopwalkFastify } from "./hopwalk.js";

const auth = betterAuth({
  baseURL: "https://example.com",
  advanced: { ipAddress: { ipAddressHeaders: ["x-client-address"] } },
});

const app = Fastify();
await app.register(hopwalkFastify);

app.addHook("onRequest", async (request) => {
  const { visitor } = hopwalkFastify.resolve(request);
  request.headers["x-client-address"] = visitor?.ip ?? "";
});

app.route({
  method: ["GET", "POST"],
  url: "/api/auth/*",
  handler: async (request, reply) => {
    const headers = fromNodeHeaders(request.headers);
    const url = new URL(request.url, "https://example.com");
    const body = request.body === undefined ? null : JSON.stringify(request.body);
    const response = await auth.handler(
      new Request(url, { method: request.method, headers, body }),
    );
    return reply.send(response);
  },
});
```

In Express, put a middleware between `app.use(hopwalkExpress)` and better-auth's handler:

```ts
import { expressAdapter } from "@hopwalk/adapter-express";
import express from "express";
import { hopwalk } from "./hopwalk.js";

const hopwalkExpress = expressAdapter(hopwalk);
const app = express();
app.use(hopwalkExpress);

app.use((req, _res, next) => {
  const { visitor } = hopwalkExpress.resolve(req);
  req.headers["x-client-address"] = visitor?.ip ?? "";
  next();
});
```

A visitor can send this header too, and better-auth now believes it wherever you hand it the headers of a request, as in `auth.api.signInEmail({ body, headers })`. That is why the example writes over it on every request and not only on better-auth's own route.

It writes the header also when there is no visitor. All requests without an address share one limit in better-auth. If the header is named but never written, that is everybody, and one person who tries a few passwords keeps everybody else from logging in for a while.

better-auth can also check `X-Forwarded-For` itself, with the addresses of your proxies in `trustedProxies`. That is enough if no other place needs the address, and if nobody can reach your app without your proxy. better-auth [doesn't see who connects](https://better-auth.com/docs/concepts/rate-limit), so somebody who goes around the proxy can make up an address there. Without either setting, it finds no address when the header holds more than one, as it does behind two proxies, and everybody shares one limit again.

## Clerk

If your app passes requests on to Clerk, Clerk expects the visitor's address as [the first one in `X-Forwarded-For`](https://clerk.com/docs/guides/dashboard/dns-domains/proxy-fapi). [`headersForNextService`](../reference/result.md#headersfornextservice) gives you exactly these headers and leaves out what a visitor made up. Call it as `hopwalkFastify.resolve(request).headersForNextService(request.headers)`, and use the result as the headers of the request that you give to `clerkFrontendApiProxy` from `@clerk/backend/proxy`. Give that request the public address of your app, as in `new URL(request.url, "https://example.com")`, because these headers no longer name the host.

## Another tool

Look for one of two things in its documentation. Either there is a place for the address, as in Sentry, or it lets you name the header that it reads, as in better-auth. For the second, use a name of your own, such as `x-client-address`, and write it on every request before the tool runs. If it has neither, turn off that it collects addresses.

To check any of these tools, send your app a request through your proxy with a made-up address:

```sh
curl -H "X-Forwarded-For: 192.0.2.1" -H "X-Real-IP: 192.0.2.1" -H "X-Client-IP: 192.0.2.1" https://your-app.example.com
```

Then look at the address that the tool shows for you, and not at a list of headers. It has to be your own. If it is `192.0.2.1`, the tool still takes it from the headers.
