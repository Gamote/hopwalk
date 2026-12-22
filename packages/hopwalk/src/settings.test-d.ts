import type { IncomingMessage } from "node:http";
import type { FastifyRequest } from "fastify";
import { expectTypeOf, test } from "vitest";
import { acme, acmeRanges, loadBalancer } from "../test/example-proxies.js";
import {
  Assurance,
  credential,
  defineProxy,
  exclusiveConnection,
  Hopwalk,
  type HopwalkInput,
  type HopwalkWarning,
  ipRanges,
  oneOf,
  proxy,
  type RequestOf,
  requestType,
} from "./index.js";

declare const nodeRequest: IncomingMessage;
declare const fastifyRequest: FastifyRequest;
declare function inputOf(request: IncomingMessage): HopwalkInput;

const headers = new Headers();
const tcpInput = { kind: "TCP", address: "203.0.113.7" } as const;
const albSubnets: readonly string[] = ["10.10.0.0/16"];
const ranges2 = ipRanges(["10.0.0.0/8"]);
const token = (input: HopwalkInput) => input.headers.get("x-token") === "s";
const acmeDefault = acme({ trust: acmeRanges });
const fastly = proxy({
  name: "fastly",
  trust: albSubnets,
  reads: { header: "fastly-client-ip" },
});
const hopwalk = new Hopwalk({
  proxies: [loadBalancer({ trust: albSubnets }), acmeDefault],
});

test("minimumAssurance takes an Assurance, its text included, and nothing else", () => {
  new Hopwalk({ minimumAssurance: Assurance.WEAK });
  new Hopwalk({ minimumAssurance: "STRONG" });
  // @ts-expect-error there are two assurances
  new Hopwalk({ minimumAssurance: "MEDIUM" });
});

test("required as a function, warnings and an exclusive connection compile", () => {
  new Hopwalk({
    proxies: [
      loadBalancer({ trust: albSubnets }),
      acme({
        trust: acmeRanges,
        required: (input) => input.headers.get("host") !== "direct.example.com",
      }),
    ],
  });
  const warned = new Hopwalk({
    proxies: [acmeDefault],
    onWarning: (warning) => expectTypeOf<typeof warning>().toEqualTypeOf<HopwalkWarning>(),
  });
  warned
    .resolve({ connection: tcpInput, headers })
    .clientWith({ minimumAssurance: Assurance.WEAK, requireFullyTrusted: false });
  new Hopwalk({
    proxies: [
      loadBalancer({
        trust: exclusiveConnection("only the load balancer may invoke the function"),
      }),
    ],
  });
});

// Credential names are scoped by proxy: one factory used twice, or a credential named like a proxy, does
// not collide; within one proxy the names stay unique.
test("credential names are scoped by proxy", () => {
  const proxyWithToken = <const N extends string>(name: N) =>
    proxy({ name, trust: credential("token", token), reads: { header: "x-token-client" } });
  new Hopwalk({ proxies: [proxyWithToken("a"), proxyWithToken("b")] });
  new Hopwalk({
    proxies: [
      proxy({ name: "a", trust: credential("acme", token), reads: { header: "x-a" } }),
      acmeDefault,
    ],
  });
});

test("proxies share one name space, and connection is reserved", () => {
  // @ts-expect-error two proxies named acme
  new Hopwalk({ proxies: [acmeDefault, acmeDefault] });
  new Hopwalk({
    // @ts-expect-error two proxies named load-balancer
    proxies: [
      proxy({ name: "load-balancer", trust: albSubnets, reads: { forwardedFor: 1 } }),
      loadBalancer({ trust: albSubnets }),
    ],
  });
  new Hopwalk({
    // @ts-expect-error a member named like another proxy
    proxies: [
      acmeDefault,
      oneOf({
        name: "cdn",
        members: [proxy({ name: "acme", trust: albSubnets, reads: { forwardedFor: 1 } }), fastly],
      }),
    ],
  });
  new Hopwalk({
    // @ts-expect-error a position named like another proxy
    proxies: [
      proxy({ name: "cdn", trust: albSubnets, reads: { forwardedFor: 1 } }),
      oneOf({ name: "cdn", members: [acmeDefault, fastly] }),
    ],
  });
  new Hopwalk({
    // @ts-expect-error connection is reserved
    proxies: [proxy({ name: "connection", trust: albSubnets, reads: { forwardedFor: 1 } })],
  });
  // @ts-expect-error connection is reserved
  new Hopwalk({ proxies: [oneOf({ name: "connection", members: [acmeDefault, fastly] })] });
  // @ts-expect-error connection is reserved
  new Hopwalk({ proxies: [loadBalancer({ trust: albSubnets, name: "connection" })] });
  new Hopwalk({
    // @ts-expect-error two unnamed proxies are both "proxy"
    proxies: [
      proxy({ trust: ranges2, reads: { forwardedFor: 1 } }),
      proxy({ trust: albSubnets, reads: { forwardedFor: 1 } }),
    ],
  });
});

// A framework request in checks: a check that reads input.request annotates it; requestType in the
// settings must cover it, and the error names the proxy.
const tlsEdge = proxy({
  name: "tls-edge",
  trust: credential(
    "client-certificate",
    (input: HopwalkInput<IncomingMessage>) => input.request.socket.remoteAddress !== undefined,
  ),
  reads: { header: "x-edge-client" },
});
const fastifyProxy = defineProxy({
  name: "fastify-edge",
  reads: { headers: ["x-edge"] },
  credentials: ["edge-secret"],
  trust: (at) =>
    at.credential(
      "edge-secret",
      (input: HopwalkInput<FastifyRequest>) => input.request.headers["x-edge-secret"] === "s",
    ),
  read: (at) => at.header("x-edge"),
});
// A check may read less than the request the settings declare.
const rawProxy = proxy({
  name: "raw-edge",
  trust: credential(
    "client-certificate",
    (input: HopwalkInput<Pick<FastifyRequest, "raw">>) =>
      input.request.raw.socket.remoteAddress !== undefined,
  ),
  reads: { header: "x-edge-client" },
});
const onFastify = new Hopwalk({
  requestType: requestType<FastifyRequest>(),
  proxies: [rawProxy, acmeDefault],
});

test("requestType covers every check that reads the request, and resolve then takes one", () => {
  expectTypeOf<RequestOf<typeof onFastify>>().toEqualTypeOf<FastifyRequest>();
  expectTypeOf<Parameters<typeof onFastify.resolve>[0]>().toEqualTypeOf<
    HopwalkInput<FastifyRequest>
  >();
  onFastify.resolve({ connection: tcpInput, headers, request: fastifyRequest });
  new Hopwalk({ requestType: requestType<FastifyRequest>(), proxies: [fastifyProxy] });
  expectTypeOf<Parameters<typeof hopwalk.resolve>[0]>().toEqualTypeOf<HopwalkInput>();
  const onNode = new Hopwalk({
    requestType: requestType<IncomingMessage>(),
    proxies: [tlsEdge],
  });
  onNode.resolve({ ...inputOf(nodeRequest), request: nodeRequest });
});

test("a request a check reads must be declared, of its type, and given to resolve", () => {
  // @ts-expect-error the proxy reads a request the settings do not declare
  new Hopwalk({ proxies: [tlsEdge] });
  // @ts-expect-error the proxy reads a request the settings do not declare
  new Hopwalk({ proxies: [fastifyProxy] });
  // @ts-expect-error a oneOf member reads a request the settings do not declare
  new Hopwalk({ proxies: [oneOf({ name: "edges", members: [fastly, tlsEdge] })] });
  new Hopwalk({
    // @ts-expect-error a proxy in a list reads a request the settings do not declare
    proxies: [
      oneOf({ name: "edges", members: [[loadBalancer({ trust: albSubnets }), tlsEdge], fastly] }),
    ],
  });
  // @ts-expect-error a Fastify request is not the Node request the proxy reads, which is its raw
  new Hopwalk({ requestType: requestType<FastifyRequest>(), proxies: [tlsEdge] });
  // @ts-expect-error the declared request has less than the proxy reads
  new Hopwalk({ requestType: requestType<Pick<FastifyRequest, "raw">>(), proxies: [fastifyProxy] });
  // @ts-expect-error the settings declare a request, so resolve needs one
  onFastify.resolve({ connection: tcpInput, headers });
  // @ts-expect-error no request type, no request
  hopwalk.resolve({ connection: tcpInput, headers, request: fastifyRequest });
  // @ts-expect-error the wrong request type
  onFastify.resolve({ connection: tcpInput, headers, request: nodeRequest });
  // @ts-expect-error a type argument would lose the proxy names; use requestType
  new Hopwalk<FastifyRequest>({ proxies: [acmeDefault] });
  // @ts-expect-error the settings key is requestType
  new Hopwalk({ request: requestType<FastifyRequest>() });
  new Hopwalk({
    requestType: requestType<FastifyRequest>(),
    proxies: [
      proxy({
        name: "web",
        trust: credential(
          "token",
          // @ts-expect-error an unannotated check never sees the request, even inline
          (input) => input.request.headers.authorization === "x",
        ),
        reads: { header: "x-web-visitor-ip" },
      }),
    ],
  });
});
