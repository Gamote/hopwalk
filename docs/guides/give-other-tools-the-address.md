# Give other tools the address

Some tools in your app work out the visitor's address by themselves, such as an error tracker, a log or a login. They don't know about hopwalk. Most of them take an address from a header like `X-Forwarded-For`, and often it is the first one there, which a visitor can make up. This page shows how to give each of them the address that hopwalk found.

| Tool                      | What it takes by itself                               | What to do                                                                                                                   |
| ------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Sentry                    | an address from the headers                           | [Set the user's address](#sentry)                                                                                            |
| OpenTelemetry             | the first address in the headers                      | [Set `client.address`](#opentelemetry)                                                                                       |
| Datadog                   | an address from the headers, if you turned that on    | [Set `http.client_ip`](#datadog)                                                                                             |
| PostHog                   | the first address in the headers, in Express          | [Set `$ip`](#posthog)                                                                                                        |
| morgan                    | what `req.ip` says                                    | [Replace `:remote-addr`](#morgan)                                                                                            |
| pino-http, nestjs-pino    | the connection, and all headers as they came          | [Replace what it logs of a request](#pino-http)                                                                              |
| better-auth               | `X-Forwarded-For`, if there is only one address in it | [Name a header of your own](#better-auth)                                                                                    |
| Clerk, through your app   | the first address in the headers                      | [Send it other headers](#clerk)                                                                                              |
| Arcjet                    | an address from the headers                           | Refuse a request without a `visitor`, then give `protect` its address as [`ipSrc`](https://docs.arcjet.com/reference/nodejs) |
| nuxt-security             | the first address in `X-Forwarded-For`                | [Name a header of your own, in Nuxt](../frameworks/nuxt.md#limit-requests-with-nuxt-security)                                |
| a package for rate limits | what `request.ip` says                                | [Give it a key](limit-requests.md)                                                                                           |

The examples import your settings from this file:

```ts
// hopwalk.ts
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import { Assurance, Hopwalk, proxy } from "hopwalk";

export const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});
export const hopwalkFastify = fastifyAdapter(hopwalk);
```

Many of these tools send what they collect to another company. If a part of the address is enough for you, [shorten it](log-addresses.md) before you hand it over.

## Sentry

Sentry [infers the address from the request](https://docs.sentry.io/platforms/javascript/guides/node/configuration/options/) unless `userInfo` is `false`. An address that you set yourself is always sent:

```ts
import * as Sentry from "@sentry/node";
import Fastify from "fastify";
import { hopwalkFastify } from "./hopwalk.js";

Sentry.init({ dsn: process.env.SENTRY_DSN, dataCollection: { userInfo: false } });

const app = Fastify();
await app.register(hopwalkFastify);
app.addHook("onRequest", async (request) => {
  Sentry.setUser({ ip_address: hopwalkFastify.resolve(request).visitor?.ip ?? null });
});
```

In Express, call `setUser` in an `app.use` before your routes. If you set the user's ID somewhere as well, write both in one call, because each call replaces the user.

Turn the guess off with `userInfo` and not with `include: { ip: false }` of `requestDataIntegration`. That one leaves the guessed address in your traces. Sentry also stores the headers of the request as they came, and `httpHeaders` beside `userInfo` says which.

## OpenTelemetry

The [instrumentation for HTTP](https://github.com/open-telemetry/opentelemetry-js/tree/main/experimental/packages/opentelemetry-instrumentation-http) lets you set attributes when a request arrives. That is before your framework sees the request, so ask `hopwalk` itself, with `nodeInput` from `@hopwalk/adapter-node`:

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

[`client.address`](https://opentelemetry.io/docs/specs/semconv/http/http-spans/) is meant to be the visitor behind all proxies, or whoever connected when nobody knows the visitor. That is why the example falls back to `connection.ip`.

## Datadog

Datadog collects the address only [when you turn it on](https://docs.datadoghq.com/tracing/trace_collection/library_config/nodejs/). A hook then puts hopwalk's address in place of the one it found:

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

In Express, write `"express"`. The name has to be your framework's. With `"http"` the hook isn't called in an app that uses a framework, and nothing tells you.

## PostHog

In Express, `setupExpressRequestContext` adds the first address in `X-Forwarded-For` to every event, as `$ip`. A property that you write yourself wins:

```ts
import Fastify from "fastify";
import { PostHog } from "posthog-node";
import { hopwalkFastify } from "./hopwalk.js";

const posthog = new PostHog(process.env.POSTHOG_KEY ?? "");
const app = Fastify();
await app.register(hopwalkFastify);

app.post("/orders", (request) => {
  const { visitor } = hopwalkFastify.resolve(request);
  posthog.capture({
    distinctId: "user-7",
    event: "order placed",
    properties: { $ip: visitor?.ip ?? null },
  });
  return { ok: true };
});
```

Write `null` when there is no visitor. With `undefined`, PostHog's own address comes back.

## morgan

`:remote-addr` is part of morgan's ready-made formats, and it is what `req.ip` says. Write [the token](https://github.com/expressjs/morgan#creating-new-tokens) anew, and every format has hopwalk's address:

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
  baseURL: "https://shop.example",
  advanced: { ipAddress: { ipAddressHeaders: ["x-client-address"] } },
});

const app = Fastify();
await app.register(hopwalkFastify);

app.route({
  method: ["GET", "POST"],
  url: "/api/auth/*",
  handler: async (request, reply) => {
    const headers = fromNodeHeaders(request.headers);
    headers.set("x-client-address", hopwalkFastify.resolve(request).visitor?.ip ?? "");
    const url = new URL(request.url, "https://shop.example");
    const body = request.body === undefined ? null : JSON.stringify(request.body);
    const response = await auth.handler(
      new Request(url, { method: request.method, headers, body }),
    );
    return reply.send(response);
  },
});
```

In Express, one line before better-auth's own handler is enough: `req.headers["x-client-address"] = hopwalkExpress.resolve(req).visitor?.ip ?? "";`. A visitor can send this header too, but your code writes over it.

Write the header on every request, also when there is no visitor. All requests without an address share one limit in better-auth. If the header is named but never written, that is everybody, and one person who tries a few passwords keeps everybody else from logging in for a while.

better-auth can also check `X-Forwarded-For` itself, with the addresses of your proxies in `trustedProxies`. That is enough if it is the only place that needs the address. Without either setting, it finds no address when the header holds more than one, as it does behind two proxies, and everybody shares one limit again.

## Clerk

If your app passes requests on to Clerk, Clerk expects the visitor's address as [the first one in `X-Forwarded-For`](https://clerk.com/docs/guides/dashboard/dns-domains/proxy-fapi). [`headersForNextService`](../reference/result.md#headersfornextservice) gives you exactly these headers and leaves out what a visitor made up. Call it as `hopwalkFastify.resolve(request).headersForNextService(request.headers)`, and use the result as the headers of the request that you give to `clerkFrontendApiProxy`.

## Another tool

Look for one of two things in its documentation. Either there is a place for the address, as in Sentry, or it lets you name the header that it reads, as in better-auth. For the second, use a name of your own, such as `x-client-address`, and write it on every request before the tool runs. If it has neither, turn off that it collects addresses.

To check any of these tools, send your app a request through your proxy with a made-up address:

```sh
curl -H "X-Forwarded-For: 192.0.2.1" -H "X-Real-IP: 192.0.2.1" -H "X-Client-IP: 192.0.2.1" https://shop.example
```

Then look at what the tool stored. It has to be your own address. If it is `192.0.2.1`, the tool still reads the headers.
