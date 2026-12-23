import { describe, expect, it, vi } from "vitest";
import { acme, acmeRanges, loadBalancer } from "../test/example-proxies.js";
import { headersOf } from "../test/walk-helpers.js";
import {
  AnomalyClass,
  Assurance,
  ConnectionKind,
  defineProxy,
  exclusiveConnection,
  Hopwalk,
  type HopwalkInput,
  type HopwalkWarning,
  ipRanges,
  proxy,
  secretHeader,
  unreadableInput,
} from "./index.js";

const LB = ipRanges(["10.10.0.0/16"], {
  exclusive: "the task security group admits only the load balancer",
});
const alb = () => loadBalancer({ trust: LB });
const tcp = (address: string) => ({ kind: ConnectionKind.TCP, address }) as const;
const viaAcme = (extra: Record<string, string> = {}) => ({
  connection: tcp("10.10.3.21"),
  headers: headersOf({
    "x-forwarded-for": "203.0.113.7, 172.68.4.9",
    "acme-client-ip": "203.0.113.7",
    ...extra,
  }),
});
const ours = (onWarning?: (warning: HopwalkWarning) => void) =>
  new Hopwalk({
    proxies: [alb(), acme({ trust: acmeRanges })],
    onWarning,
  });

describe("the result's connection", () => {
  const hopwalk = new Hopwalk();
  it.each([
    [
      { kind: ConnectionKind.TCP, address: "::ffff:10.10.3.21" },
      { kind: "TCP", ip: "10.10.3.21" },
    ],
    [{ kind: ConnectionKind.TCP }, { kind: "TCP", ip: undefined }],
    [{ kind: ConnectionKind.UNIX_SOCKET }, { kind: "UNIX_SOCKET", ip: undefined }],
    [
      { kind: ConnectionKind.PROXY_PROTOCOL, address: "10.10.0.5", source: "203.0.113.7" },
      { kind: "PROXY_PROTOCOL", ip: "10.10.0.5" },
    ],
    [
      { kind: ConnectionKind.PLATFORM, name: "aws-lambda", address: "203.0.113.7" },
      { kind: "PLATFORM", ip: "203.0.113.7", name: "aws-lambda" },
    ],
    [
      { kind: ConnectionKind.PLATFORM, name: "aws-lambda" },
      { kind: "PLATFORM", ip: undefined, name: "aws-lambda" },
    ],
  ])("reports %j by kind, with no PROXY source", (connection, expected) => {
    expect(
      hopwalk.resolve({ connection: connection as never, headers: headersOf() }).connection,
    ).toEqual(expected);
  });

  it("reports an unreadable connection, INTERNAL_ERROR, no caller", () => {
    for (const connection of ["203.0.113.7", { kind: "tls" }, null, unreadableInput().connection]) {
      const who = hopwalk.resolve({ connection: connection as never, headers: headersOf() });
      expect(who.connection).toEqual({ kind: "UNREADABLE", ip: undefined });
      expect(who.client).toBeUndefined();
      expect(who.stoppedAt).toEqual({ proxy: "connection", reason: "INTERNAL_ERROR" });
      expect(who.anomalies.map((anomaly) => anomaly.code)).toEqual(["INTERNAL_ERROR"]);
    }
  });
});

describe("given something it can't read", () => {
  const secret = "203.0.113.99";
  const headers = headersOf();
  it.each<[string, unknown]>([
    ["nothing", undefined],
    ["a text", secret],
    ["an object of another kind", { secret }],
    ["a Web request", new Request(`https://${secret}/`)],
    ["a kind in small letters", { connection: { kind: "tcp", address: secret }, headers }],
    ["a platform without a name", { connection: { kind: "PLATFORM", address: secret }, headers }],
    [
      "an object where the address belongs, as Bun's requestIP gives it",
      { connection: { kind: ConnectionKind.TCP, address: { address: secret } }, headers },
    ],
    [
      "a number for the address of a PROXY connection",
      { connection: { kind: ConnectionKind.PROXY_PROTOCOL, address: 1, source: secret }, headers },
    ],
    [
      "a list for a platform's address",
      { connection: { kind: ConnectionKind.PLATFORM, name: "host", address: [secret] }, headers },
    ],
    ["the unreadable input", unreadableInput()],
  ])("says once what it takes: %s", (_, given) => {
    const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
    const hopwalk = ours(onWarning);
    for (let time = 0; time < 2; time++)
      expect(hopwalk.resolve(given as never).stoppedAt?.reason).toBe("INTERNAL_ERROR");
    expect(onWarning.mock.calls).toEqual([
      [
        {
          code: "INPUT_UNREADABLE",
          message:
            "hopwalk: resolve() was given something that isn't an input, so there is no visitor. It takes { connection, headers }. connection.kind is one of ConnectionKind, and connection.address is text. If nodeInput() or another function made the input, give that function the request that it is made for. See https://github.com/Gamote/hopwalk/blob/main/docs/reference/codes.md#input_unreadable",
        },
      ],
    ]);
  });

  it.each<[string, HopwalkInput["connection"], string]>([
    ["a visitor who left", { kind: ConnectionKind.TCP }, "NO_CONNECTION"],
    ["a request that a framework made up", tcp(""), "NO_CONNECTION"],
    [
      "what a visitor wrote into a platform's header",
      { kind: ConnectionKind.PLATFORM, name: "host", address: `${secret}:80` },
      "INTERNAL_ERROR",
    ],
    [
      "a PROXY connection without a source",
      { kind: ConnectionKind.PROXY_PROTOCOL, address: secret } as never,
      "INTERNAL_ERROR",
    ],
  ])("says nothing about an address that can come from a request: %s", (_, connection, reason) => {
    const onWarning = vi.fn();
    const who = ours(onWarning).resolve({ connection, headers });
    expect(who.stoppedAt?.reason).toBe(reason);
    expect(onWarning).not.toHaveBeenCalled();
  });

  it("warns once about an input that throws when read, and names the error", () => {
    const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
    const input = {
      get connection(): never {
        throw new Error("gone");
      },
    };
    ours(onWarning).resolve(input as never);
    expect(onWarning.mock.calls.map(([{ code }]) => code)).toEqual(["UNEXPECTED_ERROR"]);
  });
});

describe("an empty address", () => {
  const visitor = "203.0.113.9";
  const secret = "right-right-right";
  const headers = headersOf({ "x-forwarded-for": `198.51.100.7, ${visitor}`, "x-secret": secret });
  const kinds = [
    [{ kind: ConnectionKind.TCP }, { forwardedFor: 1 }],
    [{ kind: ConnectionKind.PROXY_PROTOCOL, source: visitor }, { proxyProtocol: true }],
    [{ kind: ConnectionKind.PLATFORM, name: "host" }, { forwardedFor: 1 }],
  ] as const;

  const none: string[] = [];
  it.each([
    ["a list", LB, true, none],
    ["an optional proxy", LB, false, none],
    ["the right secret", secretHeader("x-secret", secret), true, kinds.map(([{ kind }]) => kind)],
    ["a wrong secret", secretHeader("x-secret", "other-other-other"), true, none],
    ["exclusiveConnection", exclusiveConnection("only nginx"), true, ["PLATFORM"]],
  ])(
    "gives what a missing one gives on every kind of connection: %s",
    (_, trust, required, withVisitor) => {
      for (const [connection, reads] of kinds) {
        const hopwalk = new Hopwalk({
          proxies: [proxy({ name: "nginx", trust, reads, required })],
          minimumAssurance: Assurance.WEAK,
        });
        const empty = hopwalk.resolve({ connection: { ...connection, address: "" }, headers });
        const found = withVisitor.includes(connection.kind);
        expect(empty.visitor?.ip).toBe(found ? visitor : undefined);
        expect(empty.stoppedAt?.reason).toBe(found ? undefined : "NO_CONNECTION");
        expect(empty.explain()).toBe(hopwalk.resolve({ connection, headers }).explain());
      }
    },
  );
});

describe("an error inside the library never fails a request", () => {
  it("gives INTERNAL_ERROR for a header source that throws, wherever it starts", () => {
    const who = ours().resolve({
      connection: tcp("10.10.3.21"),
      headers: {
        get: () => {
          throw new Error("broken");
        },
      },
    });
    expect(who.client).toBeUndefined();
    expect(who.fullyTrusted).toBe(false);
    expect(who.anomalies.map((anomaly) => anomaly.code)).toEqual(["INTERNAL_ERROR"]);
    expect(
      who.clientWith({
        minimumAssurance: Assurance.WEAK,
        requireFullyTrusted: false,
      }),
    ).toBeUndefined();
  });

  it("gives INTERNAL_ERROR for an input that throws when read", () => {
    const input = {
      get connection(): never {
        throw new Error("gone");
      },
      headers: headersOf(),
    };
    const who = ours().resolve(input as never);
    expect(who.stoppedAt?.reason).toBe("INTERNAL_ERROR");
    expect(who.client).toBeUndefined();
    expect(Object.isFrozen(who.anomalies[0])).toBe(true);
    expect(Object.isFrozen(who.anomalies[0]?.concern)).toBe(true);
    expect(who.connection).toEqual({ kind: "UNREADABLE", ip: undefined });
    expect(who.fullyTrusted).toBe(false);
    expect(who.proxies).toEqual([]);
    expect(who.anomalies).toEqual([
      { code: "INTERNAL_ERROR", class: "INTEGRITY", concern: { proxy: "connection" } },
    ]);
    expect(who.explain()).toBe(ours().resolve(unreadableInput()).explain());
  });
});

describe("fully trusted", () => {
  it("is false after a stop at a required proxy, and true at one that is not required", () => {
    const bypass = {
      connection: tcp("10.10.3.21"),
      headers: headersOf({ "x-forwarded-for": "198.51.100.9" }),
    };
    expect(ours().resolve(bypass).fullyTrusted).toBe(false);
    const optional = new Hopwalk({
      proxies: [alb(), acme({ trust: acmeRanges, required: false })],
    });
    expect(optional.resolve(bypass).fullyTrusted).toBe(true);
  });

  it("is false after a missing report, a proxy's own health check and PROXY_HEADER_UNREAD", () => {
    expect(
      ours().resolve({ connection: tcp("10.10.3.21"), headers: headersOf() }).fullyTrusted,
    ).toBe(false);
    expect(
      ours().resolve({
        connection: tcp("10.10.3.21"),
        headers: headersOf({ "user-agent": "Health-Check/1" }),
      }).fullyTrusted,
    ).toBe(false);
    expect(
      new Hopwalk().resolve({
        connection: {
          kind: ConnectionKind.PROXY_PROTOCOL,
          address: "10.0.0.1",
          source: "203.0.113.7",
        },
        headers: headersOf(),
      }).fullyTrusted,
    ).toBe(false);
  });

  it("is true for the address a platform gives", () => {
    const who = new Hopwalk().resolve({
      connection: { kind: ConnectionKind.PLATFORM, name: "aws-lambda", address: "203.0.113.7" },
      headers: headersOf(),
    });
    expect(who.fullyTrusted).toBe(true);
  });

  it("is false when a proxy says so (FOREIGN_SCRIPT)", () => {
    expect(ours().resolve(viaAcme({ "acme-script": "example.com" })).fullyTrusted).toBe(false);
  });

  it("is false with no client at all", () => {
    expect(
      new Hopwalk().resolve({
        connection: { kind: ConnectionKind.UNIX_SOCKET },
        headers: headersOf(),
      }).fullyTrusted,
    ).toBe(false);
  });

  it("is false when the connection has no address, also when the first proxy is not required", () => {
    const optional = new Hopwalk({ proxies: [loadBalancer({ trust: LB, required: false })] });
    const who = optional.resolve({
      connection: { kind: ConnectionKind.TCP },
      headers: headersOf(),
    });
    expect(who.stoppedAt).toEqual({ proxy: "connection", reason: "NO_CONNECTION" });
    expect(who.fullyTrusted).toBe(false);
    expect(who.anomalies.map((a) => a.code)).not.toContain("REQUIRED_PROXY_NOT_TRUSTED");
  });
});

describe("the anomaly cap", () => {
  it("says how many anomalies it dropped", () => {
    const noisy = defineProxy({
      name: "noisy",
      reads: { headers: ["x-noisy"] },
      anomalies: Object.fromEntries(
        Array.from({ length: 20 }, (_, i) => [`noise-${i}`, AnomalyClass.INFO]),
      ) as Record<string, typeof AnomalyClass.INFO>,
      trust: ["10.0.0.0/8"],
      read: (at) => {
        for (let i = 0; i < 20; i++) at.anomaly(`noise-${i}`);
        return at.header("x-noisy");
      },
    });
    const hopwalk = new Hopwalk({ proxies: [noisy] });
    const who = hopwalk.resolve({
      connection: tcp("10.0.0.1"),
      headers: headersOf({ "x-noisy": "203.0.113.7" }),
    });
    expect(who.anomalies).toHaveLength(16);
    expect(who.anomaliesDropped).toBe(4);
    expect(who.explain().split("\n")).toContain("anomalies dropped: 4");
  });
});
