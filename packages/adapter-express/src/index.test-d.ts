import type { IncomingMessage } from "node:http";
import { nodeInput } from "@hopwalk/adapter-node";
import type { Express, Request as ExpressRequest } from "express";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  credential,
  defineProxy,
  Hopwalk,
  type HopwalkInput,
  proxy,
  type ResultOf,
  requestType,
} from "hopwalk";
import { expectTypeOf, test } from "vitest";
import { expressAdapter } from "./index.js";

declare const expressApp: Express;
declare const fastifyApp: FastifyInstance;
declare const nodeRequest: IncomingMessage;
declare const expressRequest: ExpressRequest;
declare const fastifyRequest: FastifyRequest;
const loadBalancer = proxy({
  name: "load-balancer",
  trust: ["10.10.0.0/16"],
  reads: { forwardedFor: 1 },
});
const cdn = defineProxy({
  name: "cdn",
  trust: ["172.64.0.0/13"],
  reads: { headers: ["x-cdn-client"] },
  read: (at) => at.header("x-cdn-client"),
  view: (at) => ({ reported: at.report }),
});
const hopwalk = new Hopwalk({ proxies: [loadBalancer, cdn] });
const tlsEdge = proxy({
  name: "tls-edge",
  trust: credential(
    "client-certificate",
    (input: HopwalkInput<IncomingMessage>) => input.request.socket.remoteAddress !== undefined,
  ),
  reads: { header: "x-edge-client" },
});
const onExpress = new Hopwalk({
  requestType: requestType<ExpressRequest>(),
  proxies: [
    tlsEdge,
    cdn,
    proxy({
      name: "web",
      trust: credential(
        "token",
        (input: HopwalkInput<ExpressRequest>) => input.request.get("authorization") === "Bearer s",
      ),
      reads: { header: "x-web-visitor-ip" },
    }),
  ],
});
const onFastify = new Hopwalk({
  requestType: requestType<FastifyRequest>(),
  proxies: [
    proxy({
      name: "web",
      trust: credential("token", (input: HopwalkInput<FastifyRequest>) => input.request.ip !== ""),
      reads: { header: "x-web-visitor-ip" },
    }),
  ],
});
declare function proxyProtocolSource(socket: unknown): string | undefined;
const nlb = new Hopwalk({
  proxies: [proxy({ name: "nlb", trust: ["10.10.0.0/20"], reads: { proxyProtocol: true } })],
});

test("the middleware is Express's, and resolve() gives the instance's result", () => {
  const forExpress = expressAdapter(hopwalk);
  expressApp.use(forExpress);
  expressApp.get("/reports", (req) => {
    const whoHere = forExpress.resolve(req);
    expectTypeOf<typeof whoHere>().toEqualTypeOf<ResultOf<typeof hopwalk>>();
    expectTypeOf<
      NonNullable<ReturnType<typeof whoHere.clientWith<"WEAK">>>["infrastructure"]
    >().toEqualTypeOf<false>();
  });
  forExpress.resolve(nodeRequest);
  // @ts-expect-error a Fastify request to the Express adapter
  forExpress.resolve(fastifyRequest);
  // @ts-expect-error the Express middleware is not a Fastify plugin
  void fastifyApp.register(forExpress);
});

test("an input option builds the input, and a request type flows into resolve()", () => {
  expressAdapter(nlb, {
    input: (r) => {
      const base = nodeInput(r);
      const source = proxyProtocolSource(r.socket);
      return source === undefined
        ? base
        : {
            connection: { kind: "PROXY_PROTOCOL", address: r.socket.remoteAddress, source },
            headers: base.headers,
          };
    },
  })
    .resolve(expressRequest)
    .at("nlb");
  const forExpressTyped = expressAdapter(onExpress);
  expressApp.get("/typed", (r) => {
    forExpressTyped.resolve(r).at("tls-edge");
  });
  expressAdapter(hopwalk, {
    input: (req) => ({ ...nodeInput(req), connection: { kind: "TCP", address: "10.10.3.21" } }),
  })
    .resolve(expressRequest)
    .at("cdn");
  expressAdapter(onExpress).resolve(expressRequest);
  // @ts-expect-error the settings declare Express's request
  forExpressTyped.resolve(nodeRequest);
});

test("Express's request is not a header source, though it has a get", () => {
  // @ts-expect-error its get returns string | undefined, and reads req.headers, which keeps one of two lines
  hopwalk.resolve({ connection: { kind: "TCP" }, headers: expressRequest });
});

test("the instance comes first, the request is Express's, and input returns an input", () => {
  // @ts-expect-error Express does not pass a Fastify request
  expressAdapter(onFastify);
  // @ts-expect-error the instance comes first
  expressAdapter({ input: nodeInput });
  // @ts-expect-error input returns an input
  expressAdapter(hopwalk, { input: () => "203.0.113.7" });
});
