import type { IncomingMessage } from "node:http";
import { nodeInput } from "@hopwalk/adapter-node";
import type { FastifyRequest } from "fastify";
import { credential, Hopwalk, type HopwalkInput, proxy, type ResultOf, requestType } from "hopwalk";
import type Koa from "koa";
import { expectTypeOf, test } from "vitest";
import { koaAdapter } from "./index.js";

declare const app: Koa;
declare const typedApp: Koa<{ user: string }, { trace: string }>;
declare const nodeRequest: IncomingMessage;
declare const fastifyRequest: FastifyRequest;
const hopwalk = new Hopwalk({
  proxies: [proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
});

test("the adapter and its lists are Koa's middlewares, also in an app with its own state", () => {
  const forKoa = koaAdapter(hopwalk);
  app.use(forKoa);
  app.use(forKoa.allowOnly(["203.0.113.0/24"]));
  typedApp.use(forKoa);
  typedApp.use((ctx) => {
    const result = forKoa.resolve(ctx);
    expectTypeOf<typeof result>().toEqualTypeOf<ResultOf<typeof hopwalk>>();
  });
  // @ts-expect-error resolve takes the context, not Node's request
  forKoa.resolve(nodeRequest);
  // @ts-expect-error a Fastify request to the Koa adapter
  forKoa.resolve(fastifyRequest);
});

test("the settings may declare Koa's context, and nothing else", () => {
  const onKoa = new Hopwalk({
    requestType: requestType<Koa.Context>(),
    proxies: [
      proxy({
        name: "gateway",
        trust: credential("path", (input: HopwalkInput<Koa.Context>) => input.request.path === "/"),
        reads: { header: "x-client" },
      }),
    ],
  });
  const onFastify = new Hopwalk({
    requestType: requestType<FastifyRequest>(),
    proxies: [
      proxy({
        name: "gateway",
        trust: credential("ip", (input: HopwalkInput<FastifyRequest>) => input.request.ip !== ""),
        reads: { header: "x-client" },
      }),
    ],
  });
  koaAdapter(onKoa);
  // @ts-expect-error Koa does not pass a Fastify request
  koaAdapter(onFastify);
  koaAdapter(hopwalk, { input: (ctx) => nodeInput(ctx.req) });
  // @ts-expect-error input returns an input
  koaAdapter(hopwalk, { input: () => "203.0.113.7" });
});
