import { describe, expect, it } from "vitest";
import { walkThrough } from "../test/walk-helpers.js";
import {
  ConnectionKind,
  defineProxy,
  type IpRanges,
  ipRanges,
  type TrustFunction,
} from "./index.js";

describe("what a check may see", () => {
  it("never sees the PROXY protocol source, which the sender writes", () => {
    const seen: unknown[] = [];
    const front = defineProxy({
      name: "front",
      reads: { proxyProtocol: true },
      trust: (at) => {
        seen.push((at.connection as { source?: unknown }).source);
        return (at.connection as { source?: unknown }).source === "203.0.113.50"
          ? at.inRanges(ipRanges(["198.51.100.0/24"]))
          : undefined;
      },
      read: (at) => at.proxySource(),
    });
    const result = walkThrough([front], {
      connection: {
        kind: ConnectionKind.PROXY_PROTOCOL,
        address: "198.51.100.1",
        source: "203.0.113.50",
      },
    });
    expect(seen).toEqual([undefined]);
    expect(result.stoppedAt).toEqual({ proxy: "front", reason: "NOT_TRUSTED" });
  });

  it.each([
    [
      "a TCP peer",
      { kind: ConnectionKind.TCP, address: "198.51.100.1" },
      { kind: "TCP", address: "198.51.100.1" },
    ],
    ["a Unix socket", { kind: ConnectionKind.UNIX_SOCKET }, { kind: "UNIX_SOCKET" }],
    [
      "a PROXY connection",
      { kind: ConnectionKind.PROXY_PROTOCOL, address: "198.51.100.1", source: "203.0.113.50" },
      { kind: "PROXY_PROTOCOL", address: "198.51.100.1" },
    ],
    [
      "a platform start",
      { kind: ConnectionKind.PLATFORM, name: "aws-lambda", address: "203.0.113.7" },
      { kind: "PLATFORM", name: "aws-lambda", address: "203.0.113.7" },
    ],
    [
      "a platform start declared strong",
      { kind: ConnectionKind.PLATFORM, name: "aws-lambda", treatAsStrong: "only we invoke it" },
      { kind: "PLATFORM", name: "aws-lambda", treatAsStrong: "only we invoke it" },
    ],
    [
      "a platform start that says how many entries the platform appended",
      { kind: ConnectionKind.PLATFORM, name: "aws-lambda", forwardedFor: 1 },
      { kind: "PLATFORM", name: "aws-lambda", forwardedFor: 1 },
    ],
  ])("sees %s with its kind and address", (_, connection, expected) => {
    const seen: unknown[] = [];
    const front = defineProxy({
      name: "front",
      reads: { proxyProtocol: true },
      trust: (at) => {
        seen.push(at.connection);
        return undefined;
      },
      read: (at) => at.proxySource(),
    });
    walkThrough([front], { connection });
    expect(seen).toStrictEqual([expected]);
  });

  it("sees the current address: the connection's, then the last trusted proxy's report", () => {
    const seen: unknown[] = [];
    const lan = ipRanges(["10.0.0.0/8"]);
    const hop = (name: string) =>
      defineProxy({
        name,
        reads: { forwardedFor: 1 },
        trust: (at) => {
          seen.push(at.address);
          return at.inRanges(lan);
        },
        read: (at) => at.forwardedFor(1),
      });
    walkThrough([hop("inner"), hop("outer")], {
      connection: { kind: ConnectionKind.TCP, address: "10.1.2.3" },
      headers: { "x-forwarded-for": "203.0.113.7, 10.4.5.6" },
    });
    expect(seen).toEqual(["10.1.2.3", "10.4.5.6"]);
  });
});

describe("a check that does not pass", () => {
  const lan = ipRanges(["10.0.0.0/8"]);
  it.each<[string, TrustFunction<never, never, never>, unknown, unknown, string[]]>([
    [
      "inRanges on a connection with no address",
      (at) => at.inRanges(lan),
      { kind: ConnectionKind.UNIX_SOCKET },
      { proxy: "connection", reason: "NO_CONNECTION" },
      [],
    ],
    [
      "treatAsStrong of a check that did not pass",
      (at) => at.treatAsStrong("only our load balancer reaches the app", at.inRanges(lan)),
      { kind: ConnectionKind.TCP, address: "198.51.100.9" },
      { proxy: "lb", reason: "NOT_TRUSTED" },
      ["REQUIRED_PROXY_NOT_TRUSTED"],
    ],
  ])(
    "is not trusted, raising no TRUST_CHECK_ERROR: %s",
    (_, trust, connection, stoppedAt, codes) => {
      const lb = defineProxy({
        name: "lb",
        reads: { forwardedFor: 1 },
        trust,
        read: (at) => at.forwardedFor(1),
      });
      const result = walkThrough([lb], {
        connection,
        headers: { "x-forwarded-for": "203.0.113.7" },
      });
      expect(result.stoppedAt).toEqual(stoppedAt);
      expect(result.codes).toEqual(codes);
    },
  );
});

describe("inRanges", () => {
  const through = (set: IpRanges) =>
    walkThrough(
      [
        defineProxy({
          name: "lb",
          reads: { forwardedFor: 1 },
          trust: (at) => at.inRanges(set),
          read: (at) => at.forwardedFor(1),
        }),
      ],
      {
        connection: { kind: ConnectionKind.TCP, address: "10.1.2.3" },
        headers: { "x-forwarded-for": "203.0.113.7" },
      },
    ).caller;

  it("is strong on an exclusive set and weak on a copy of a shared set that claims exclusive", () => {
    const shared = ipRanges(["10.0.0.0/8"]);
    expect(through(ipRanges(shared, { exclusive: "only our load balancer" }))).toMatchObject({
      ip: "203.0.113.7",
      assurance: "STRONG",
    });
    expect(through({ ...shared, exclusive: "only our load balancer" })).toMatchObject({
      ip: "203.0.113.7",
      assurance: "WEAK",
    });
  });
});

describe("all", () => {
  const exclusive = ipRanges(["10.0.0.0/8"], {
    exclusive: "only our load balancer reaches the app",
  });
  const shared = ipRanges(["10.0.0.0/8"]);

  it.each([
    ["an exclusive set, then a shared one", exclusive, shared, "STRONG"],
    ["a shared set, then an exclusive one", shared, exclusive, "STRONG"],
    ["two shared sets", shared, shared, "WEAK"],
  ])("takes the assurance of the strongest part: %s", (_, first, second, assurance) => {
    const lb = defineProxy({
      name: "lb",
      reads: { forwardedFor: 1 },
      trust: (at) => at.all(at.inRanges(first), at.inRanges(second)),
      read: (at) => at.forwardedFor(1),
    });
    const result = walkThrough([lb], {
      connection: { kind: ConnectionKind.TCP, address: "10.1.2.3" },
      headers: { "x-forwarded-for": "203.0.113.7" },
    });
    expect(result.caller).toMatchObject({ ip: "203.0.113.7", via: "lb", assurance });
  });
});
