import type { IncomingMessage } from "node:http";
import type { FastifyRequest } from "fastify";
import type { HopwalkInput } from "hopwalk";
import { assertType, test } from "vitest";
import { nodeInput } from "./index.js";

declare const nodeRequest: IncomingMessage;
declare const fastifyRequest: FastifyRequest;

test("nodeInput takes a Node request and gives an input", () => {
  assertType<HopwalkInput>(nodeInput(nodeRequest));
  // @ts-expect-error a Fastify request is not a Node request
  nodeInput(fastifyRequest);
});
