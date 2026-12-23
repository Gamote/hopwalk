# Testing

You can test your app with the real hopwalk, so there is nothing to mock. Send it a request that looks like one from your proxy, and every check runs as it does in production.

## With Fastify

[`app.inject`](https://fastify.dev/docs/latest/Guides/Testing/) lets you choose the address that a request comes from:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

async function createApp() {
  const hopwalk = new Hopwalk({
    proxies: [
      proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } }),
    ],
    minimumAssurance: Assurance.WEAK,
  });
  const hopwalkFastify = fastifyAdapter(hopwalk);
  const app = Fastify();
  await app.register(hopwalkFastify);
  app.get("/", (request) => hopwalkFastify.resolve(request).visitor?.ip ?? "unknown");
  return app;
}

test("a visitor who comes through the load balancer", async () => {
  const app = await createApp();
  const response = await app.inject({
    url: "/",
    remoteAddress: "10.10.3.21", // the load balancer
    headers: { "x-forwarded-for": "192.0.2.1, 203.0.113.7" }, // made up, then real
  });
  assert.equal(response.body, "203.0.113.7");
});

test("a visitor who goes around it", async () => {
  const app = await createApp();
  const response = await app.inject({
    url: "/",
    remoteAddress: "198.51.100.4",
    headers: { "x-forwarded-for": "192.0.2.1" },
  });
  assert.equal(response.body, "unknown");
});
```

These two tests are worth having in every app: one with a made-up address in front of the real one, and one that goes around the proxy. In your own project, import the function that creates your app, and [pass hopwalk to it](share-the-address.md#pass-hopwalk-to-a-function) if a test needs other settings.

## With more than one proxy

Send what the last proxy sends. Behind Cloudflare and a load balancer there are two ways around, so three requests are worth testing:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import { Assurance, Hopwalk } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import { awsAlb } from "@hopwalk/proxy-aws-alb";
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";

async function createApp() {
  const hopwalk = new Hopwalk({
    proxies: [awsAlb({ trust: ["10.10.0.0/16"] }), cloudflare({ trust: cloudflareRanges })],
    minimumAssurance: Assurance.WEAK,
  });
  const hopwalkFastify = fastifyAdapter(hopwalk);
  const app = Fastify();
  await app.register(hopwalkFastify);
  app.get("/", (request) => hopwalkFastify.resolve(request).visitor?.ip ?? "unknown");
  return app;
}

const requests = [
  {
    name: "a visitor who made up an address",
    from: "10.10.3.21", // the load balancer
    headers: {
      "x-forwarded-for": "192.0.2.1, 203.0.113.7, 172.68.4.9", // made up, the visitor, Cloudflare
      "cf-connecting-ip": "203.0.113.7",
    },
    answer: "203.0.113.7",
  },
  {
    name: "a visitor who goes around Cloudflare",
    from: "10.10.3.21",
    headers: {
      "x-forwarded-for": "192.0.2.1, 198.51.100.4", // made up, their real address
      "cf-connecting-ip": "192.0.2.1",
    },
    answer: "unknown",
  },
  {
    name: "a visitor who goes around both",
    from: "198.51.100.4",
    headers: { "x-forwarded-for": "192.0.2.1", "cf-connecting-ip": "192.0.2.1" },
    answer: "unknown",
  },
];

for (const { name, from, headers, answer } of requests) {
  test(name, async () => {
    const app = await createApp();
    const response = await app.inject({ url: "/", remoteAddress: from, headers });
    assert.equal(response.body, answer);
  });
}
```

`172.68.4.9` is one of Cloudflare's addresses.

Copy the headers from a real request to your deployed app, and change only the addresses. If you write them from your settings instead, a mistake in the settings is in the test as well, and the test passes.

## Your settings alone

`resolve` needs no server, so you can also check your settings against a list of requests:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { Assurance, ConnectionKind, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

const requests = [
  { from: "10.10.3.21", header: "203.0.113.7", visitor: "203.0.113.7" },
  { from: "10.10.3.21", header: "192.0.2.1, 203.0.113.7", visitor: "203.0.113.7" },
  { from: "198.51.100.4", header: "192.0.2.1", visitor: undefined },
];

for (const { from, header, visitor } of requests) {
  test(`from ${from} with ${header}`, () => {
    const result = hopwalk.resolve({
      connection: { kind: ConnectionKind.TCP, address: from },
      headers: new Headers({ "x-forwarded-for": header }),
    });
    assert.equal(result.visitor?.ip, visitor, result.explain());
  });
}
```

With `result.explain()` as the message, a failing test tells you where hopwalk stopped.

## With Express

Express has no `inject`. A test connects to a real server, and the request then comes from `127.0.0.1`. So let the test say where it comes from, which takes one more package:

```sh
pnpm add @hopwalk/adapter-node
```

```ts
import express from "express";
import { Assurance, ConnectionKind, Hopwalk, proxy } from "hopwalk";
import { expressAdapter } from "@hopwalk/adapter-express";
import { nodeInput } from "@hopwalk/adapter-node";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});

// In production, call it without an address.
export function createApp(testAddress?: string) {
  const hopwalkExpress = expressAdapter(hopwalk, {
    input: (req) =>
      testAddress === undefined
        ? nodeInput(req)
        : { ...nodeInput(req), connection: { kind: ConnectionKind.TCP, address: testAddress } },
  });
  const app = express();
  app.use(hopwalkExpress);
  app.get("/", (req, res) => {
    res.send(hopwalkExpress.resolve(req).visitor?.ip ?? "unknown");
  });
  return app;
}
```

Now `createApp("10.10.3.21")` plays the load balancer, and `createApp("198.51.100.4")` a visitor who goes around it.

## With Hono

`app.request` takes the connection as its third argument, in the form in which `@hono/node-server` passes it on:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { Assurance, Hopwalk, proxy } from "hopwalk";
import { honoAdapter } from "@hopwalk/adapter-hono";

const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
  minimumAssurance: Assurance.WEAK,
});
const hopwalkHono = honoAdapter(hopwalk);
const app = new Hono();
app.use(hopwalkHono);
app.get("/", (c) => c.text(hopwalkHono.resolve(c).visitor?.ip ?? "unknown"));

function ask(address: string) {
  const rawHeaders = ["X-Forwarded-For", "192.0.2.1, 203.0.113.7"]; // made up, then real
  return app.request("/", {}, { incoming: { socket: { remoteAddress: address }, rawHeaders } });
}

test("a visitor who comes through the load balancer", async () => {
  const response = await ask("10.10.3.21");
  assert.equal(await response.text(), "203.0.113.7");
});

test("a visitor who goes around it", async () => {
  const response = await ask("198.51.100.4");
  assert.equal(await response.text(), "unknown");
});
```

hopwalk reads the headers from `rawHeaders`, so write them there and not in the second argument.

## With Koa or NestJS

The adapter for Koa takes the same option `input` as [the one for Express](#with-express), with `nodeInput(ctx.req)`. NestJS on Express works like Express, and on Fastify your app has [`inject`](#with-fastify) after `await app.init()`.

## With a secret

If your settings check a secret, give the app a different one in the tests, such as `GATEWAY_SECRET=only-for-the-tests`, and send it in the header. Test a wrong one too.

## After you deploy

Tests can't show how your proxy is set up. Once the app is deployed, send it a request with a made-up address, in the header that your settings read:

```sh
curl -H "X-Forwarded-For: 192.0.2.1" https://your-app.example.com
```

The app should see your own address. If it sees `192.0.2.1`, the proxy passes on what visitors write. After that, call your server directly, around the proxy. It should refuse the connection, or at least not give you an address.

If your settings name a header for [`http` or `https`](http-or-https.md), send a made-up one over `http` too:

```sh
curl -H "X-Forwarded-Proto: https" http://your-app.example.com
```

`request.protocol` should be `http`. If it is `https`, the proxy passes on what visitors write, so [let it write the header itself](http-or-https.md#pass-on-https). If the proxy answers with a redirect to `https`, your app never sees such a request. Send one over `https` then, with a made-up `http`:

```sh
curl -H "X-Forwarded-Proto: http" https://your-app.example.com
```

Now `request.protocol` should be `https`, and `http` means that the proxy passes on what visitors write.
