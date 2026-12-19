import type { IncomingMessage } from "node:http";
import type { FastifyRequest } from "fastify";
import { expectTypeOf, test } from "vitest";
import { acme, acmeRanges, loadBalancer } from "../test/example-proxies.js";
import {
  createAdapter,
  credential,
  Hopwalk,
  type HopwalkInput,
  proxy,
  type ResultOf,
  requestType,
} from "./index.js";

declare const fastifyRequest: FastifyRequest;
declare function inputOf(request: IncomingMessage): HopwalkInput;
// A framework hopwalk has no adapter for: the request type comes from input.
declare const koaContext: { readonly req: IncomingMessage; readonly app: { proxy: boolean } };

const acmeDefault = acme({ trust: acmeRanges });
const hopwalk = new Hopwalk({
  proxies: [loadBalancer({ trust: ["10.10.0.0/16"] }), acmeDefault],
});
const onFastify = new Hopwalk({
  requestType: requestType<FastifyRequest>(),
  proxies: [
    acmeDefault,
    proxy({
      name: "web",
      trust: credential(
        "token",
        (input: HopwalkInput<FastifyRequest>) => input.request.headers.authorization === "Bearer s",
      ),
      reads: { header: "x-web-visitor-ip" },
    }),
  ],
});

test("createAdapter takes its request type from input", () => {
  const forKoa = createAdapter(hopwalk, {
    name: "koa",
    input: (ctx: typeof koaContext) => inputOf(ctx.req),
    trustsEveryProxy: (ctx) => ctx.app.proxy,
  });
  forKoa.capture(koaContext);
  expectTypeOf<ReturnType<typeof forKoa.resolve>>().toEqualTypeOf<ResultOf<typeof hopwalk>>();
  forKoa.resolve(koaContext).at("acme").view?.clientIp;
  // @ts-expect-error a request input does not take
  forKoa.resolve(fastifyRequest);
});

test("the settings' request type must be one input takes, and a name is required", () => {
  // @ts-expect-error the settings declare Fastify's request, which the input does not take
  createAdapter(onFastify, { name: "koa", input: (ctx: typeof koaContext) => inputOf(ctx.req) });
  // @ts-expect-error a name is required
  createAdapter(hopwalk, { input: (ctx: typeof koaContext) => inputOf(ctx.req) });
});
