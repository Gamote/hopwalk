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
import { fastifyAdapter } from "./index.js";

declare const expressApp: Express;
declare const fastifyApp: FastifyInstance;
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

test("the plugin is Fastify's, and resolve() gives the instance's result", () => {
  const mcp = fastifyAdapter(hopwalk);
  void fastifyApp.register(mcp);
  expectTypeOf<ReturnType<typeof mcp.resolve>>().toEqualTypeOf<ResultOf<typeof hopwalk>>();
  mcp.resolve(fastifyRequest).at("cdn").view?.reported;
  const viaFastify = fastifyAdapter(hopwalk).resolve(fastifyRequest);
  expectTypeOf<typeof viaFastify>().toEqualTypeOf<ResultOf<typeof hopwalk>>();
  // @ts-expect-error an Express request to the Fastify adapter
  mcp.resolve(expressRequest);
  // @ts-expect-error the Fastify plugin is not Express middleware
  expressApp.use(mcp);
});

test("an input option builds the input, and a request type flows into resolve()", () => {
  fastifyAdapter(nlb, {
    input: (raw) => ({
      connection: {
        kind: "PROXY_PROTOCOL",
        address: raw.socket.remoteAddress,
        source: proxyProtocolSource(raw.socket) ?? "",
      },
      headers: nodeInput(raw).headers,
    }),
  }).resolve(fastifyRequest);
  fastifyAdapter(onFastify).resolve(fastifyRequest);
});

test("the request is Fastify's, and input returns an input", () => {
  // @ts-expect-error Fastify does not pass an Express request
  fastifyAdapter(onExpress);
  fastifyAdapter(hopwalk, {
    // @ts-expect-error a bare string connection
    input: (raw) => ({ connection: "203.0.113.7", headers: nodeInput(raw).headers }),
  });
});
