import type { IncomingMessage } from "node:http";
import { assertType, expectTypeOf, test } from "vitest";
import { ConnectionKind, type HopwalkInput, unreadableInput } from "./index.js";

declare const nodeRequest: IncomingMessage;
const headers = new Headers();

test("a connection is one of five kinds", () => {
  expectTypeOf<ConnectionKind>().toEqualTypeOf<
    "TCP" | "UNIX_SOCKET" | "PROXY_PROTOCOL" | "PLATFORM" | "UNREADABLE"
  >();
});

test("the connection is an object of one of the forms, and headers have Fetch's get", () => {
  assertType<readonly HopwalkInput[]>([
    { connection: { kind: "TCP", address: "203.0.113.7" }, headers },
    { connection: { kind: "TCP" }, headers },
    { connection: { kind: "TCP", address: undefined }, headers },
    { connection: { kind: ConnectionKind.UNIX_SOCKET }, headers },
    {
      connection: { kind: "PROXY_PROTOCOL", address: "10.10.0.5", source: "203.0.113.7" },
      headers,
    },
    { connection: { kind: "PROXY_PROTOCOL", source: "203.0.113.7" }, headers },
    { connection: { kind: "PLATFORM", name: "aws-lambda" }, headers },
    { connection: { kind: "PLATFORM", name: "aws-lambda", address: null }, headers },
    {
      connection: {
        kind: "PLATFORM",
        name: "aws-lambda",
        address: "203.0.113.7",
        treatAsStrong: "only the function URL may invoke the function",
      },
      headers: { get: (name: string) => (name === "x" ? "y" : null) },
    },
    { connection: { kind: "TCP", address: "203.0.113.7" }, headers, protocol: "https" },
    { connection: { kind: "TCP", address: "203.0.113.7" }, headers, protocol: undefined },
    unreadableInput(),
  ]);
});

test("an input outside the forms does not compile, and only the library makes the unreadable form", () => {
  // @ts-expect-error a bare string could mean a TCP peer or a platform's statement
  assertType<HopwalkInput>({ connection: "203.0.113.7", headers });
  // @ts-expect-error headers are required
  assertType<HopwalkInput>({ connection: { kind: "TCP" } });
  // @ts-expect-error the protocol is http or https, without the colon of a URL
  assertType<HopwalkInput>({ connection: { kind: "TCP" }, headers, protocol: "https:" });
  // @ts-expect-error a platform start says which platform
  assertType<HopwalkInput>({ connection: { kind: "PLATFORM" }, headers });
  assertType<HopwalkInput>({
    // @ts-expect-error treatAsStrong is a reason
    connection: { kind: "PLATFORM", name: "aws-lambda", treatAsStrong: true },
    headers,
  });
  assertType<HopwalkInput>({
    // @ts-expect-error a PROXY connection carries its source
    connection: { kind: "PROXY_PROTOCOL", address: "10.0.0.1" },
    headers,
  });
  assertType<HopwalkInput>({
    // @ts-expect-error an unknown kind
    connection: { kind: "tls", address: "203.0.113.7" },
    headers,
  });
  assertType<HopwalkInput>({
    connection: { kind: "TCP" },
    // @ts-expect-error a plain record is not a header source
    headers: { "x-forwarded-for": "203.0.113.7" },
  });
  // @ts-expect-error only the library makes the unreadable form
  assertType<HopwalkInput>({ connection: { kind: "UNREADABLE" }, headers });
  // @ts-expect-error null is not an address on a TCP connection
  assertType<HopwalkInput>({ connection: { kind: "TCP", address: null }, headers });
  assertType<HopwalkInput>({
    // @ts-expect-error a Unix socket has no address
    connection: { kind: "UNIX_SOCKET", address: "/run/app.sock" },
    headers,
  });
  // @ts-expect-error a Node request is not an input
  assertType<HopwalkInput>(nodeRequest);
});

test("an input carries a request only with a request type", () => {
  assertType<HopwalkInput>({
    connection: { kind: "TCP" },
    headers,
    // @ts-expect-error without a request type, the input has no request
    request: nodeRequest,
  });
  assertType<HopwalkInput<IncomingMessage>>({
    connection: { kind: "TCP" },
    headers,
    request: nodeRequest,
  });
});
