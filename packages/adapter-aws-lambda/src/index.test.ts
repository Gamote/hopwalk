import { exclusiveConnection, Hopwalk, proxy } from "hopwalk";
import { describe, expect, it } from "vitest";
import { awsLambdaInput } from "./index.js";

// Events cut down from the examples on AWS's pages.

/** A function URL, or an HTTP API with payload format 2.0: repeated headers are joined by AWS. */
const format2 = (headers: Record<string, string> = {}, sourceIp = "203.0.113.7") => ({
  version: "2.0",
  headers,
  requestContext: { http: { method: "GET", path: "/", sourceIp } },
});

/** A REST API, or an HTTP API with payload format 1.0: `headers` keeps the last line of each name. */
const format1 = (
  multiValueHeaders: Record<string, string[]> | null,
  headers: Record<string, string> | null,
) => ({
  httpMethod: "GET",
  headers,
  multiValueHeaders,
  requestContext: { httpMethod: "GET", identity: { sourceIp: "203.0.113.7" } },
});

const elb = { targetGroupArn: "arn:aws:elasticloadbalancing:eu-west-1:123456789012:targetgroup/x" };

describe("awsLambdaInput", () => {
  it("reads a function URL's event, or payload format 2.0: the address AWS filled in, and the headers", () => {
    const input = awsLambdaInput(format2({ "x-test": "a,b", "x-empty": "" }));
    expect(input.connection).toEqual({
      kind: "PLATFORM",
      name: "aws-lambda",
      address: "203.0.113.7",
      forwardedFor: 0,
    });
    expect(input.protocol).toBe("https");
    expect(input.headers.get("X-Test")).toBe("a,b");
    expect(input.headers.get("x-empty")).toBe("");
    expect(input.headers.get("absent")).toBeNull();
  });

  it("reads a REST API's event, or payload format 1.0: every line of a header, whatever its spelling", () => {
    const input = awsLambdaInput(
      format1(
        { "X-Test": ["a", "b"], Host: ["example.com"] },
        { "X-Test": "b", Host: "example.com" },
      ),
    );
    expect(input.connection).toEqual({
      kind: "PLATFORM",
      name: "aws-lambda",
      address: "203.0.113.7",
      forwardedFor: 0,
    });
    expect(input.protocol).toBe("https");
    expect(input.headers.get("x-test")).toBe("a, b");
    expect(input.headers.get("host")).toBe("example.com");
  });

  it("reads the single headers when the event has no list of them, and none when it has neither", () => {
    expect(awsLambdaInput(format1({}, { "X-Test": "a" })).headers.get("x-test")).toBe("a");
    expect(awsLambdaInput(format1(null, { "X-Test": "a" })).headers.get("x-test")).toBe("a");
    expect(awsLambdaInput(format1(null, null)).headers.get("x-test")).toBeNull();
    const absent = { ...format2(), headers: { "x-test": undefined } };
    expect(awsLambdaInput(absent).headers.get("x-test")).toBeNull();
  });

  it.each([
    ["single headers", { headers: { "x-forwarded-for": "1.1.1.1, 203.0.113.7" } }],
    ["lists of headers", { multiValueHeaders: { "x-forwarded-for": ["1.1.1.1", "203.0.113.7"] } }],
  ])(
    "reads a load balancer's event with %s: no address and no protocol, since the event has none",
    (_, headers) => {
      const input = awsLambdaInput({ requestContext: { elb }, ...headers });
      expect(input.connection).toEqual({ kind: "PLATFORM", name: "aws-lambda", forwardedFor: 0 });
      expect(input.protocol).toBeUndefined();
      expect(input.headers.get("x-forwarded-for")).toBe("1.1.1.1, 203.0.113.7");
    },
  );

  it("passes the reason in treatAsStrong on", () => {
    const reason = "only the function URL may invoke the function";
    const who = new Hopwalk().resolve(awsLambdaInput(format2(), { treatAsStrong: reason }));
    expect(who.client).toMatchObject({ ip: "203.0.113.7", assurance: "STRONG" });
    expect(new Hopwalk().resolve(awsLambdaInput(format2())).client?.assurance).toBe("WEAK");
  });
});

describe("the X-Forwarded-For entry AWS may append", () => {
  it.each([
    ["the last entry is the address AWS saw", "1.1.1.1, 203.0.113.7", "203.0.113.7", 1],
    ["it is the only entry", "203.0.113.7", "203.0.113.7", 1],
    ["it is the same IPv6 address, spelled differently", "2001:DB8:0::7", "2001:db8::7", 1],
    [
      "only an earlier entry is, which a visitor can write",
      "203.0.113.7, 1.1.1.1",
      "203.0.113.7",
      0,
    ],
    ["the last entry is empty", "203.0.113.7,", "203.0.113.7", 0],
    ["neither is an address", "unknown", "unknown", 0],
  ])("is counted or not when %s", (_, forwardedFor, sourceIp, expected) => {
    const { connection } = awsLambdaInput(format2({ "x-forwarded-for": forwardedFor }, sourceIp));
    expect(connection).toMatchObject({ address: sourceIp, forwardedFor: expected });
  });
});

describe("a header the event has under two spellings", () => {
  // The event is an object, and AWS's page says the order of request parameters is not preserved, so
  // nothing says which line the last proxy wrote.
  const event = format1(
    { "X-Forwarded-For": ["198.51.100.20"], "x-forwarded-for": ["1.1.1.1"] },
    { "X-Forwarded-For": "198.51.100.20", "x-forwarded-for": "1.1.1.1" },
  );

  it("is never guessed at: a proxy that reads it gives no client", () => {
    const front = proxy({ name: "front", trust: ["203.0.113.0/24"], reads: { forwardedFor: 1 } });
    const who = new Hopwalk({ proxies: [front] }).resolve(awsLambdaInput(event));
    expect(who.client).toBeUndefined();
    expect(who.stoppedAt).toEqual({ proxy: "front", reason: "INTERNAL_ERROR" });
  });

  it("costs only the protocol when it is the one that says it", () => {
    const alb = proxy({
      name: "alb",
      trust: exclusiveConnection("only the load balancer may invoke the function"),
      reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
    });
    const event = {
      requestContext: { elb },
      headers: {
        "x-forwarded-for": "203.0.113.7",
        "X-Forwarded-Proto": "https",
        "x-forwarded-proto": "http",
      },
    };
    const result = new Hopwalk({ proxies: [alb], onWarning: () => {} }).resolve(
      awsLambdaInput(event),
    );
    expect(result.client?.ip).toBe("203.0.113.7");
    expect([result.fullyTrusted, result.protocol]).toEqual([true, undefined]);
  });

  it("changes nothing when no proxy reads it", () => {
    expect(new Hopwalk().resolve(awsLambdaInput(event)).client?.ip).toBe("203.0.113.7");
  });
});

describe("awsLambdaInput never throws", () => {
  it.each([
    ["nothing", undefined],
    ["text", "event"],
    ["the event's requestContext", format2().requestContext],
    ["a queue's event", { Records: [{ eventSource: "aws:sqs", body: "{}" }] }],
    [
      "an event with no address and no load balancer",
      { headers: {}, requestContext: { http: {} } },
    ],
    ["an address that is not text", { headers: {}, requestContext: { http: { sourceIp: 7 } } }],
    ["headers that are not an object", { ...format2(), headers: "x-test: a" }],
    ["a header that is neither text nor a list of it", { ...format2(), headers: { "x-test": 7 } }],
    [
      "a list with something else in it",
      { ...format2(), multiValueHeaders: { "x-test": ["a", 7] } },
    ],
  ])("gives the unreadable input for %s", (_, event) => {
    expect(awsLambdaInput(event as never).connection.kind).toBe("UNREADABLE");
  });

  it("gives the unreadable input when reading the event throws", () => {
    const event = {
      get requestContext(): never {
        throw new Error("gone");
      },
    };
    expect(awsLambdaInput(event).connection.kind).toBe("UNREADABLE");
  });
});
