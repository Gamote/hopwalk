import type { IncomingMessage } from "node:http";
import type { FastifyRequest } from "fastify";
import { expectTypeOf, test } from "vitest";
import { acme, acmeRanges, loadBalancer } from "../test/example-proxies.js";
import { type AnyProxy, Hopwalk, ipRanges, type ResultOf } from "./index.js";

declare const peerAddress: string;
declare const someRequest: Request;
declare const nodeRequest: IncomingMessage;
declare const fastifyRequest: FastifyRequest;

const headers = new Headers();
const tcpInput = { kind: "TCP", address: "203.0.113.7" } as const;
const albSubnets: readonly string[] = ["10.10.0.0/16"];
const hopwalk = new Hopwalk({
  proxies: [
    loadBalancer({
      trust: ipRanges(albSubnets, {
        exclusive: "the task security group admits only the load balancer",
      }),
    }),
    acme({ trust: acmeRanges }),
  ],
});

test("an instance needs no settings, and resolves a Fetch request's headers", () => {
  new Hopwalk();
  new Hopwalk({});
  hopwalk.resolve({
    connection: { kind: "TCP", address: peerAddress },
    headers: someRequest.headers,
  });
});

test("ResultOf, a generic function over any instance, and a resolve taken off the instance", () => {
  const who = hopwalk.resolve({ connection: tcpInput, headers });
  expectTypeOf<ResultOf<typeof hopwalk>>().toEqualTypeOf<typeof who>();
  function describeAny<H extends readonly AnyProxy[], R>(instance: Hopwalk<H, R>): string {
    return instance.describeSettings();
  }
  describeAny(hopwalk);
  describeAny(new Hopwalk());
  const { resolve } = hopwalk;
  expectTypeOf<ReturnType<typeof resolve>>().toEqualTypeOf<typeof who>();
});

test("resolve takes an input, never a request or a bare address", () => {
  // @ts-expect-error a bare string connection
  hopwalk.resolve({ connection: "203.0.113.7", headers });
  // @ts-expect-error a Node request is not an input
  hopwalk.resolve(nodeRequest);
  // @ts-expect-error Fastify's headers are a plain object, which is not a header source
  hopwalk.resolve({ connection: tcpInput, headers: fastifyRequest.headers });
});
