import { describe, expect, it, vi } from "vitest";
import { acme, acmeRanges, loadBalancer } from "../test/example-proxies.js";
import { tcp, walkThrough } from "../test/walk-helpers.js";
import {
  AnomalyClass,
  Assurance,
  type Connection,
  ConnectionKind,
  credential,
  defineProxy,
  exclusiveConnection,
  Hopwalk,
  ipRanges,
  oneOf,
  proxy,
  type TrustConnection,
} from "./index.js";

const LB = ipRanges(["10.10.0.0/16"], {
  exclusive: "the task security group admits only the load balancer",
});
const sharedLb = ipRanges(["10.10.0.0/16"]);

describe("the start, without proxies", () => {
  it("gives the TCP peer as the caller, strong, and reads no header", () => {
    const get = vi.fn(() => null);
    const result = walkThrough([], { connection: tcp("203.0.113.7"), headers: { get } });
    expect(result.caller).toEqual({
      ip: "203.0.113.7",
      via: "connection",
      assurance: "STRONG",
      infrastructure: false,
    });
    expect(result.stoppedAt).toBeUndefined();
    expect(result.fullyTrusted).toBe(true);
    expect(get).not.toHaveBeenCalled();
  });

  it("gives no caller on a Unix socket, NO_CONNECTION", () => {
    const result = walkThrough([], { connection: { kind: ConnectionKind.UNIX_SOCKET } });
    expect(result.caller).toBeUndefined();
    expect(result.stoppedAt).toEqual({ proxy: "connection", reason: "NO_CONNECTION" });
  });

  it("gives no caller when the client left, NO_CONNECTION", () => {
    expect(walkThrough([], { connection: { kind: ConnectionKind.TCP } }).stoppedAt).toEqual({
      proxy: "connection",
      reason: "NO_CONNECTION",
    });
  });

  it("gives no caller for a PROXY connection no proxy reads, PROXY_HEADER_UNREAD", () => {
    const result = walkThrough([], {
      connection: {
        kind: ConnectionKind.PROXY_PROTOCOL,
        address: "10.10.0.5",
        source: "203.0.113.7",
      },
    });
    expect(result.caller).toBeUndefined();
    expect(result.codes).toEqual(["PROXY_HEADER_UNREAD"]);
    expect(result.anomalies[0]?.concern).toEqual({ proxy: "connection" });
    expect(result.fullyTrusted).toBe(false);
    expect(result.stoppedAt).toEqual({ proxy: "connection", reason: "NOT_TRUSTED" });
  });

  it("raises both NO_CONNECTION and PROXY_HEADER_UNREAD for a PROXY connection without an address", () => {
    const result = walkThrough([], {
      connection: { kind: ConnectionKind.PROXY_PROTOCOL, source: "203.0.113.7" },
    });
    expect(result.stoppedAt).toEqual({ proxy: "connection", reason: "NO_CONNECTION" });
    expect(result.codes).toEqual(["PROXY_HEADER_UNREAD"]);
  });

  it("reads no PROXY source through a first proxy that does not read it", () => {
    const alb = loadBalancer({ trust: LB });
    const result = walkThrough([alb], {
      connection: {
        kind: ConnectionKind.PROXY_PROTOCOL,
        address: "10.10.3.21",
        source: "198.51.100.66",
      },
      headers: { "x-forwarded-for": "203.0.113.7" },
    });
    expect(result.caller).toBeUndefined();
    expect(result.codes).toEqual(["PROXY_HEADER_UNREAD"]);
  });

  it("gives a platform's address as weak, and as strong with the app's reason on the connection", () => {
    const connection = {
      kind: ConnectionKind.PLATFORM,
      name: "aws-lambda",
      address: "203.0.113.7",
    };
    const weak = walkThrough([], { connection });
    expect(weak.caller).toEqual({
      ip: "203.0.113.7",
      via: "connection",
      assurance: "WEAK",
      infrastructure: false,
    });
    expect(weak.fullyTrusted).toBe(true);
    const strong = walkThrough([], {
      connection: {
        ...connection,
        treatAsStrong: "only the function URL may invoke the function",
      },
    });
    expect(strong.caller).toEqual({ ...weak.caller, assurance: "STRONG" });
    expect(strong.fullyTrusted).toBe(true);
  });

  it("gives the unreadable connection no caller and INTERNAL_ERROR, even before a proxy with an exclusive connection", () => {
    const nginx = proxy({
      name: "nginx",
      trust: exclusiveConnection("only nginx has access to the socket"),
      reads: { forwardedFor: 1 },
    });
    const result = walkThrough([nginx], {
      connection: "203.0.113.7",
      headers: { "x-forwarded-for": "198.51.100.9" },
    });
    expect(result.caller).toBeUndefined();
    expect(result.stoppedAt).toEqual({ proxy: "connection", reason: "INTERNAL_ERROR" });
    expect(result.codes).toEqual(["INTERNAL_ERROR"]);
    expect(result.records["nginx"]).toBeUndefined();
  });
});

describe("a first proxy with an exclusive connection", () => {
  const nginx = proxy({
    name: "nginx",
    trust: exclusiveConnection("only nginx has access to the socket"),
    reads: { forwardedFor: 1 },
  });

  it("is strong on a Unix socket", () => {
    const result = walkThrough([nginx], {
      connection: { kind: ConnectionKind.UNIX_SOCKET },
      headers: { "x-forwarded-for": "203.0.113.7" },
    });
    expect(result.caller).toEqual({
      ip: "203.0.113.7",
      via: "nginx",
      assurance: "STRONG",
      infrastructure: false,
    });
  });

  it("is weak on a platform, strong only where the connection says treatAsStrong", () => {
    const connection = { kind: ConnectionKind.PLATFORM, name: "aws-lambda" };
    const headers = { "x-forwarded-for": "203.0.113.7" };
    expect(walkThrough([nginx], { connection, headers }).caller?.assurance).toBe("WEAK");
    const declared = { ...connection, treatAsStrong: "only the load balancer invokes it" };
    expect(walkThrough([nginx], { connection: declared, headers }).caller?.assurance).toBe(
      "STRONG",
    );
  });

  it("fails on a TCP connection: the check does not pass", () => {
    const result = walkThrough([nginx], {
      connection: tcp("198.51.100.9"),
      headers: { "x-forwarded-for": "203.0.113.7" },
    });
    expect(result.caller).toMatchObject({ ip: "198.51.100.9", via: "connection" });
    expect(result.stoppedAt).toEqual({ proxy: "nginx", reason: "NOT_TRUSTED" });
    expect(result.codes).toEqual(["REQUIRED_PROXY_NOT_TRUSTED"]);
  });

  it("gives NO_CONNECTION for TCP without an address, as for a Unix socket handed over as a file descriptor", () => {
    const result = walkThrough([nginx], {
      connection: { kind: ConnectionKind.TCP },
      headers: { "x-forwarded-for": "203.0.113.7" },
    });
    expect(result.caller).toBeUndefined();
    expect(result.stoppedAt).toEqual({ proxy: "connection", reason: "NO_CONNECTION" });
    expect(result.codes).toEqual([]);
  });
});

describe("the three ways a walk stops", () => {
  const alb = loadBalancer({ trust: LB });
  const cdn = proxy({
    name: "cdn",
    trust: ["198.51.100.0/24"],
    reads: { header: "x-cdn-client" },
  });

  it("a failed check: the caller is the last trusted report", () => {
    const result = walkThrough([alb, cdn], {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": "203.0.113.50" },
    });
    expect(result.caller).toEqual({
      ip: "203.0.113.50",
      via: "load-balancer",
      assurance: "STRONG",
      infrastructure: false,
    });
    expect(result.stoppedAt).toEqual({ proxy: "cdn", reason: "NOT_TRUSTED" });
    expect(result.records["load-balancer"]).toMatchObject({
      status: "TRUSTED",
      assurance: "STRONG",
      reported: "203.0.113.50",
    });
    expect(result.records["cdn"]).toMatchObject({
      status: "NOT_TRUSTED",
      reason: "NOT_TRUSTED",
    });
    expect(result.fullyTrusted).toBe(false);
  });

  it("a trusted proxy without a valid report leaves no caller", () => {
    const missing = walkThrough([alb], { connection: tcp("10.10.3.21") });
    expect(missing.caller).toBeUndefined();
    expect(missing.stoppedAt).toEqual({ proxy: "load-balancer", reason: "REPORT_MISSING" });
    expect(missing.codes).toEqual(["REPORT_MISSING"]);
    expect(missing.records["load-balancer"]).toMatchObject({
      status: "REPORT_FAILED",
      assurance: "STRONG",
    });
    const invalid = walkThrough([alb], {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": "unknown" },
    });
    expect(invalid.stoppedAt).toEqual({ proxy: "load-balancer", reason: "REPORT_INVALID" });
    expect(invalid.codes).toEqual(["REPORT_INVALID"]);
  });

  it("a missing report: the proxy's own address is never returned as a person", () => {
    const result = walkThrough([alb], {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": "" },
    });
    expect(result.caller).toBeUndefined();
  });

  describe("a proxy's own health check", () => {
    const healthCheck = { "user-agent": "Health-Check/1" };

    it("makes a request the first proxy started its address, as infrastructure, with STARTED_AT_PROXY alone", () => {
      const result = walkThrough([alb], { connection: tcp("10.10.3.21"), headers: healthCheck });
      expect(result.caller).toEqual({
        ip: "10.10.3.21",
        via: "connection",
        assurance: "STRONG",
        infrastructure: true,
      });
      expect(result.stoppedAt).toEqual({ proxy: "load-balancer", reason: "STARTED_AT_PROXY" });
      expect(result.codes).toEqual(["STARTED_AT_PROXY"]);
      expect(result.anomalies[0]?.class).toBe(AnomalyClass.INFO);
      expect(result.records["load-balancer"]?.status).toBe("STARTED_AT_PROXY");
      expect(result.fullyTrusted).toBe(false);
    });

    it("needs everything the proxy forwards to be absent: an empty value is not absent", () => {
      const empty = walkThrough([alb], {
        connection: tcp("10.10.3.21"),
        headers: { ...healthCheck, "x-forwarded-for": "" },
      });
      expect(empty.stoppedAt).toEqual({ proxy: "load-balancer", reason: "REPORT_INVALID" });
      const forwarded = walkThrough([alb], {
        connection: tcp("10.10.3.21"),
        headers: { ...healthCheck, "x-forwarded-for": "203.0.113.7" },
      });
      expect(forwarded.caller).toMatchObject({ ip: "203.0.113.7", infrastructure: false });
      expect(forwarded.codes).toEqual([]);
    });

    it("needs the exact User-Agent: another value, or two lines, is an ordinary walk", () => {
      expect(
        walkThrough([alb], {
          connection: tcp("10.10.3.21"),
          headers: { "user-agent": "Health-Check/1 " },
        }).stoppedAt?.reason,
      ).toBe("REPORT_MISSING");
      const twoLines = { "user-agent": ["Health-Check/1", "Health-Check/1"] };
      expect(
        walkThrough([alb], { connection: tcp("10.10.3.21"), headers: twoLines }).stoppedAt?.reason,
      ).toBe("REPORT_MISSING");
    });

    it("on a proxy that is read from Forwarded, needs that header to be absent", () => {
      const gateway = proxy({
        name: "gateway",
        trust: ["10.20.0.0/16"],
        reads: { forwarded: 1 },
        healthCheck: { userAgent: "Health-Check/1" },
      });
      const from = (headers: Record<string, string>) =>
        walkThrough([gateway], {
          connection: tcp("10.20.0.5"),
          headers: { ...healthCheck, ...headers },
        }).stoppedAt?.reason;
      expect(from({ "x-forwarded-for": "198.51.100.1" })).toBe("STARTED_AT_PROXY");
      expect(from({ forwarded: "for=unknown" })).toBe("REPORT_MISSING");
    });

    it("applies only after the check passed", () => {
      const result = walkThrough([alb], { connection: tcp("198.51.100.9"), headers: healthCheck });
      expect(result.stoppedAt).toEqual({ proxy: "load-balancer", reason: "NOT_TRUSTED" });
      expect(result.caller?.infrastructure).toBe(false);
    });

    it("applies only to the first proxy: behind another proxy a load balancer's health check is a missing report", () => {
      const ingress = proxy({
        name: "ingress-nginx",
        trust: ipRanges(["10.0.0.0/8"]),
        reads: { forwardedFor: 1 },
      });
      const result = walkThrough([ingress, alb], {
        connection: tcp("10.0.4.4"),
        headers: { ...healthCheck, "x-forwarded-for": "10.10.3.21" },
      });
      expect(result.stoppedAt).toEqual({ proxy: "load-balancer", reason: "REPORT_MISSING" });
      expect(result.codes).toEqual(["REPORT_MISSING"]);
    });

    it("on a proxy with several declared reads, one with a value makes an ordinary walk", () => {
      const gateway = defineProxy({
        name: "gateway",
        reads: { headers: ["x-gateway-client", "x-gateway-alt"] },
        healthCheck: { userAgent: "GatewayProbe/1.0" },
        trust: ipRanges(["10.20.0.0/16"]),
        read: (at) => at.header("x-gateway-client"),
      });
      const result = walkThrough([gateway], {
        connection: tcp("10.20.0.5"),
        headers: { "user-agent": "GatewayProbe/1.0", "x-gateway-alt": "198.51.100.1" },
      });
      expect(result.stoppedAt).toEqual({ proxy: "gateway", reason: "REPORT_MISSING" });
      expect(result.codes).toEqual(["REPORT_MISSING"]);
    });

    it("on a proxy that reads no X-Forwarded-For, applies whatever X-Forwarded-For holds", () => {
      const gateway = defineProxy({
        name: "gateway",
        reads: { headers: ["x-gateway-client"] },
        healthCheck: { userAgent: "GatewayProbe/1.0" },
        trust: ipRanges(["10.20.0.0/16"]),
        read: (at) => at.header("x-gateway-client"),
      });
      const result = walkThrough([gateway], {
        connection: tcp("10.20.0.5"),
        headers: { "user-agent": "GatewayProbe/1.0", "x-forwarded-for": "198.51.100.1" },
      });
      expect(result.stoppedAt).toEqual({ proxy: "gateway", reason: "STARTED_AT_PROXY" });
      expect(result.codes).toEqual(["STARTED_AT_PROXY"]);
    });

    it("gives no caller when the start has no address, still STARTED_AT_PROXY", () => {
      const lambda = loadBalancer({
        trust: exclusiveConnection("only the load balancer may invoke the function"),
      });
      const result = walkThrough([lambda], {
        connection: { kind: ConnectionKind.PLATFORM, name: "aws-lambda" },
        headers: healthCheck,
      });
      expect(result.caller).toBeUndefined();
      expect(result.stoppedAt).toEqual({ proxy: "load-balancer", reason: "STARTED_AT_PROXY" });
      expect(result.codes).toEqual(["STARTED_AT_PROXY"]);
      expect(result.fullyTrusted).toBe(false);
    });

    it("never raises REQUIRED_PROXY_NOT_TRUSTED", () => {
      const acmeLike = proxy({
        name: "cdn",
        trust: ["198.51.100.0/24"],
        reads: { header: "x-cdn-client" },
      });
      const result = walkThrough([alb, acmeLike], {
        connection: tcp("10.10.3.21"),
        headers: healthCheck,
      });
      expect(result.codes).toEqual(["STARTED_AT_PROXY"]);
      expect(result.records["cdn"]).toBeUndefined();
    });
  });
});

describe("required proxies", () => {
  const alb = loadBalancer({ trust: LB });
  const edge = (required: Parameters<typeof proxy>[0]["required"]) =>
    proxy({
      name: "cdn",
      trust: ["198.51.100.0/24"],
      reads: { header: "x-cdn-client" },
      required,
    });
  const direct = {
    connection: tcp("10.10.3.21"),
    headers: { "x-forwarded-for": "203.0.113.50", host: "direct.example.com" },
  };

  it("reports a failed check at a required proxy", () => {
    const result = walkThrough([alb, edge(undefined)], direct);
    expect(result.codes).toEqual(["REQUIRED_PROXY_NOT_TRUSTED"]);
    expect(result.anomalies[0]?.concern).toEqual({ proxy: "cdn" });
    expect(result.fullyTrusted).toBe(false);
  });

  it("reports nothing at a proxy that is not required: fully trusted", () => {
    const result = walkThrough([alb, edge(false)], direct);
    expect(result.caller).toMatchObject({
      ip: "203.0.113.50",
      via: "load-balancer",
      assurance: "STRONG",
    });
    expect(result.codes).toEqual([]);
    expect(result.fullyTrusted).toBe(true);
  });

  it("takes a function of the input, without the request, counting only exactly false as not required", () => {
    const directHosts = new Set(["direct.example.com"]);
    const seen: unknown[] = [];
    const byHost = edge((input) => {
      seen.push("request" in input);
      return !directHosts.has(input.headers.get("host") ?? "");
    });
    expect(walkThrough([alb, byHost], { ...direct, request: { any: "request" } }).codes).toEqual(
      [],
    );
    expect(seen).toEqual([false]);
    const other = { ...direct, headers: { ...direct.headers, host: "other.example.com" } };
    expect(walkThrough([alb, byHost], other).codes).toEqual(["REQUIRED_PROXY_NOT_TRUSTED"]);
    const empty = { ...direct, headers: { ...direct.headers, host: "" } };
    expect(walkThrough([alb, byHost], empty).codes).toEqual(["REQUIRED_PROXY_NOT_TRUSTED"]);
    const noHost = {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": "203.0.113.50" },
    };
    expect(walkThrough([alb, byHost], noHost).codes).toEqual(["REQUIRED_PROXY_NOT_TRUSTED"]);
  });

  it.each([
    ["true", () => true],
    ["a string", () => "false"],
    ["zero", () => 0],
    ["undefined", () => undefined],
  ])("counts %s as required", (_, fn) => {
    expect(walkThrough([alb, edge(fn as () => boolean)], direct).codes).toEqual([
      "REQUIRED_PROXY_NOT_TRUSTED",
    ]);
  });

  it("counts a throw or a promise as required, with TRUST_CHECK_ERROR", () => {
    const throws = edge(() => {
      throw new Error("no host");
    });
    const result = walkThrough([alb, throws], direct);
    expect(result.codes).toEqual(["TRUST_CHECK_ERROR", "REQUIRED_PROXY_NOT_TRUSTED"]);
    expect(result.anomalies[0]?.concern).toEqual({ proxy: "cdn" });
    const promise = edge((async () => false) as unknown as () => boolean);
    expect(walkThrough([alb, promise], direct).codes).toEqual([
      "TRUST_CHECK_ERROR",
      "REQUIRED_PROXY_NOT_TRUSTED",
    ]);
  });

  describe("a check without an answer", () => {
    const CDN = "198.51.100.4";
    const checked = (check: () => unknown, options: object = {}) =>
      proxy({
        name: "cdn",
        trust: [ipRanges(["198.51.100.0/24"]), credential("token", check as () => boolean)],
        reads: { header: "x-cdn-client" },
        ...options,
      });
    const throws = () => {
      throw new Error("broken");
    };
    const callablePromise = Object.assign(() => true, {
      // biome-ignore lint/suspicious/noThenProperty: some libraries return such a function as a promise
      then: () => {},
    });
    const optional = { required: false };
    const near = proxy({ name: "near", trust: LB, reads: { forwardedFor: 1 } });
    const other = proxy({ name: "other", trust: ["192.0.2.0/24"], reads: { forwardedFor: 1 } });
    const throughCdn = {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": CDN, "x-cdn-client": "203.0.113.7" },
    };

    it.each<[string, readonly unknown[]]>([
      ["by a throw", [near, checked(throws, optional)]],
      ["by a promise", [near, checked(async () => true, optional)]],
      ["by a promise that is a function too", [near, checked(() => callablePromise, optional)]],
      [
        "in a oneOf",
        [near, oneOf({ name: "cdns", members: [checked(throws), other], ...optional })],
      ],
      [
        "further out in a member of a oneOf",
        [
          oneOf({
            name: "ways",
            members: [[near, checked(throws, optional)], other],
          }),
        ],
      ],
    ])(
      "makes a proxy required that isn't, and never gives its own address as a visitor's: %s",
      (_, proxies) => {
        const result = walkThrough(proxies, throughCdn);
        expect(result.codes).toEqual(["TRUST_CHECK_ERROR", "REQUIRED_PROXY_NOT_TRUSTED"]);
        expect(result.fullyTrusted).toBe(false);
        expect(result.warned).toEqual(["UNEXPECTED_ERROR"]);
      },
    );

    it("changes nothing where a function says that the request may go around the proxy", () => {
      const skips = { required: () => false };
      for (const position of [
        checked(throws, skips),
        oneOf({ name: "cdns", members: [checked(throws), other], ...skips }),
      ]) {
        const result = walkThrough([near, position], throughCdn);
        expect(result.codes).toEqual(["TRUST_CHECK_ERROR"]);
        expect(result.fullyTrusted).toBe(true);
      }
    });

    it("isn't one that says no", () => {
      for (const answer of [false, undefined, "true"]) {
        const result = walkThrough([near, checked(() => answer, optional)], throughCdn);
        expect(result.codes).toEqual(["HEADER_WITHOUT_ITS_PROXY"]);
        expect(result.fullyTrusted).toBe(true);
      }
    });
  });

  describe("a check beside ranges that the address isn't in", () => {
    const ranges = ipRanges(["198.51.100.0/24"]);
    const reads = { header: "x-cdn-client" };
    const cdn = (trust: unknown, required?: boolean) =>
      proxy({ name: "cdn", trust: trust as never, reads, required });
    const other = proxy({ name: "other", trust: ["192.0.2.0/24"], reads });
    const unreadable = {
      get: () => {
        throw new Error("broken");
      },
    };
    const places: readonly ((trust: unknown) => unknown)[] = [
      (trust) => cdn(trust),
      (trust) => cdn(trust, false),
      (trust) => oneOf({ name: "cdns", members: [cdn(trust), other] }),
      (trust) => oneOf({ name: "cdns", members: [other, cdn(trust)], required: false }),
    ];

    it.each<[string, Connection]>([
      ["another address", tcp("203.0.113.9")],
      ["no address", { kind: ConnectionKind.TCP }],
      ["a Unix socket", { kind: ConnectionKind.UNIX_SOCKET }],
      ["a platform", { kind: ConnectionKind.PLATFORM, name: "host", address: "203.0.113.9" }],
    ])("isn't asked, and the ranges alone give the answer: %s", (_, connection) => {
      const check = vi.fn((): boolean => {
        throw new Error("no signature");
      });
      const own = credential("signature", check);
      const second = credential("certificate", check);
      for (const headers of [{}, { "x-cdn-client": "203.0.113.7" }, unreadable])
        for (const place of places)
          for (const list of [
            [ranges, own],
            [own, ranges, second],
          ])
            expect(walkThrough([place(list)], { connection, headers })).toEqual(
              walkThrough([place(ranges)], { connection, headers }),
            );
      expect(check).not.toHaveBeenCalled();
    });
  });

  it("calls the function only when the check fails at its proxy", () => {
    const fn = vi.fn(() => false);
    walkThrough([alb, edge(fn)], {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": "198.51.100.4", "x-cdn-client": "203.0.113.7" },
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it("makes a missing report an integrity anomaly whatever required says", () => {
    const result = walkThrough([loadBalancer({ trust: LB, required: false })], {
      connection: tcp("10.10.3.21"),
    });
    expect(result.codes).toEqual(["REPORT_MISSING"]);
    expect(result.fullyTrusted).toBe(false);
  });
});

describe("oneOf", () => {
  const alb = loadBalancer({ trust: LB });
  const acmeLike = proxy({
    name: "acme",
    trust: ["172.68.0.0/16"],
    reads: { header: "x-acme-client" },
  });
  const fastly = proxy({
    name: "fastly",
    trust: ["151.101.0.0/16"],
    reads: { header: "fastly-client-ip" },
  });
  const cdn = oneOf({ name: "cdn", members: [acmeLike, fastly] });
  const via = (edgeAddress: string) => ({
    connection: tcp("10.10.3.21"),
    headers: {
      "x-forwarded-for": edgeAddress,
      "x-acme-client": "203.0.113.7",
      "fastly-client-ip": "198.51.100.7",
    },
  });

  it("uses the report of the member whose check passed", () => {
    const result = walkThrough([alb, cdn], via("172.68.4.9"));
    expect(result.caller).toEqual({
      ip: "203.0.113.7",
      via: "acme",
      assurance: "WEAK",
      infrastructure: false,
    });
    expect(result.listed).toEqual(["load-balancer", "cdn", "acme"]);
    expect(result.views["cdn"]).toEqual({ chosen: "acme" });
    expect(result.records["cdn"]).toMatchObject({ status: "TRUSTED", reported: "203.0.113.7" });
    expect(result.records["fastly"]).toMatchObject({ status: "NOT_TRUSTED" });
    expect(walkThrough([alb, cdn], via("151.101.1.1")).caller?.via).toBe("fastly");
  });

  it("stops at the position when no member passes", () => {
    const result = walkThrough([alb, cdn], via("203.0.113.99"));
    expect(result.stoppedAt).toEqual({ proxy: "cdn", reason: "NOT_TRUSTED" });
    expect(result.caller).toMatchObject({ ip: "203.0.113.99", via: "load-balancer" });
    expect(result.codes).toEqual(["REQUIRED_PROXY_NOT_TRUSTED"]);
  });

  it("leaves no caller when two members pass: AMBIGUOUS_PROXY", () => {
    const overlapping = proxy({
      name: "other",
      trust: ["172.68.4.0/24", "192.0.2.0/24"],
      reads: { header: "x-other" },
    });
    const result = walkThrough(
      [alb, oneOf({ name: "cdn", members: [acmeLike, overlapping] })],
      via("172.68.4.9"),
    );
    expect(result.caller).toBeUndefined();
    expect(result.stoppedAt).toEqual({ proxy: "cdn", reason: "AMBIGUOUS_PROXY" });
    expect(result.codes).toEqual(["AMBIGUOUS_PROXY"]);
    expect(result.anomalies[0]?.concern).toEqual({ proxy: "cdn" });
    const ambiguous = { status: "NOT_TRUSTED", reason: "AMBIGUOUS_PROXY" };
    expect(result.records["cdn"]).toEqual(ambiguous);
    expect(result.records["acme"]).toEqual(ambiguous);
    expect(result.records["other"]).toEqual(ambiguous);
  });

  it("never tries another member when the chosen member's read fails", () => {
    const result = walkThrough([alb, cdn], {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": "172.68.4.9", "fastly-client-ip": "198.51.100.7" },
    });
    expect(result.caller).toBeUndefined();
    expect(result.stoppedAt).toEqual({ proxy: "acme", reason: "REPORT_MISSING" });
    expect(result.records["cdn"]?.status).toBe("REPORT_FAILED");
  });

  it("raises only TRUST_CHECK_ERROR and INTERNAL_ERROR from members that did not pass", () => {
    const noisy = defineProxy({
      name: "noisy",
      reads: { headers: ["x-noisy"] },
      anomalies: { "noisy-said-so": AnomalyClass.SUSPICIOUS },
      trust: (at) => {
        at.anomaly("noisy-said-so");
        return undefined;
      },
      read: (at) => at.header("x-noisy"),
    });
    const throwing = defineProxy({
      name: "throwing",
      reads: { headers: ["x-throwing"] },
      trust: () => {
        throw new Error("broken");
      },
      read: (at) => at.header("x-throwing"),
    });
    const result = walkThrough(
      [alb, oneOf({ name: "cdn", members: [noisy, throwing, acmeLike] })],
      via("172.68.4.9"),
    );
    expect(result.caller?.via).toBe("acme");
    expect(result.codes).toEqual(["TRUST_CHECK_ERROR"]);
    expect(result.anomalies[0]?.concern).toEqual({ proxy: "throwing" });
  });

  it("keeps the reason a member's check gives", () => {
    const picky = defineProxy({
      name: "picky",
      reads: { headers: ["x-picky"] },
      reasons: ["wrong-data-center"],
      trust: (at) => at.reject("wrong-data-center"),
      read: (at) => at.header("x-picky"),
    });
    const result = walkThrough(
      [alb, oneOf({ name: "cdn", members: [picky, acmeLike] })],
      via("172.68.4.9"),
    );
    expect(result.records["picky"]).toMatchObject({
      status: "NOT_TRUSTED",
      reason: "wrong-data-center",
    });
  });

  it("tells a socket from two platforms by a function in each member", () => {
    const only = (name: string, fits: (connection: TrustConnection) => boolean) =>
      defineProxy({
        name,
        trust: (at) => (fits(at.connection) ? at.exclusiveConnection() : undefined),
        reads: { forwardedFor: 1 },
        read: (at) => at.forwardedFor(1),
      });
    const platform = (name: string) => ({ kind: ConnectionKind.PLATFORM, name }) as const;
    const on = (name: string) =>
      only(name, (from) => from.kind === ConnectionKind.PLATFORM && from.name === name);
    const settings = [
      oneOf({
        name: "front",
        members: [
          only("nginx", ({ kind }) => kind === ConnectionKind.UNIX_SOCKET),
          on("vercel"),
          on("lambda"),
        ],
      }),
    ];
    const headers = { "x-forwarded-for": "203.0.113.7" };
    const via = (connection: Connection) => walkThrough(settings, { connection, headers }).caller;
    expect(via({ kind: ConnectionKind.UNIX_SOCKET })).toMatchObject({
      ip: "203.0.113.7",
      via: "nginx",
    });
    expect(via(platform("vercel"))).toMatchObject({ ip: "203.0.113.7", via: "vercel" });
    expect(via(platform("lambda"))).toMatchObject({ ip: "203.0.113.7", via: "lambda" });
  });

  describe("chooses between an exclusive connection and another member, whichever comes first", () => {
    const reads = { forwardedFor: 1 } as const;
    const socket = proxy({
      name: "socket",
      trust: exclusiveConnection("only nginx has access to the socket"),
      reads,
    });
    const range = ["10.10.0.0/16"] as const;
    const byRanges = proxy({ name: "other", trust: range, reads });
    const byFunction = defineProxy({
      name: "other",
      trust: (at) => at.inRanges(ipRanges(range)),
      reads,
      read: (at) => at.forwardedFor(1),
    });

    it.each<[string, readonly unknown[]]>([
      ["ranges second", [socket, byRanges]],
      ["ranges first", [byRanges, socket]],
      ["a function second", [socket, byFunction]],
      ["a function first", [byFunction, socket]],
    ])("%s", (_, members) => {
      const settings = [oneOf({ name: "front", members: members as never })];
      const headers = { "x-forwarded-for": "203.0.113.7" };
      const unixSocket = { kind: ConnectionKind.UNIX_SOCKET } as const;
      const onSocket = walkThrough(settings, { connection: unixSocket, headers });
      const overTcp = walkThrough(settings, { connection: tcp("10.10.3.21"), headers });
      expect(onSocket.caller).toMatchObject({
        ip: "203.0.113.7",
        via: "socket",
        assurance: "STRONG",
      });
      expect(overTcp.caller).toMatchObject({ ip: "203.0.113.7", via: "other", assurance: "WEAK" });
    });
  });
});

describe("a list of proxies as a member of a oneOf", () => {
  const VISITOR = "203.0.113.7";
  const COLLEAGUE = "10.80.1.7";
  const STRANGER = "198.51.100.4";
  const CDN = "172.68.4.9";
  const reads = { forwardedFor: 1 } as const;
  const balancer = loadBalancer({ trust: ["10.10.0.0/16"] });
  const cdn = proxy({ name: "cdn", trust: ["172.64.0.0/13"], reads: { header: "x-cdn-client" } });
  const gatewayRanges = ipRanges(["10.50.0.0/16"], { exclusive: "only the gateway's subnet" });
  const gateway = proxy({ name: "gateway", trust: gatewayRanges, reads });
  const at = (name: string, range: string, required?: boolean) =>
    proxy({ name, trust: [range], reads, required });
  const wayIn = (...members: readonly unknown[]) =>
    oneOf({ name: "way-in", members: members as never });
  const settings = [wayIn([balancer, cdn], gateway)];
  const missed = (name: string, ip: string) => ({
    caller: { ip },
    stopped: { proxy: name, reason: "NOT_TRUSTED" },
    codes: ["REQUIRED_PROXY_NOT_TRUSTED"],
  });

  interface Case {
    readonly proxies?: readonly unknown[];
    readonly from: string;
    readonly forwarded?: string;
    readonly headers?: Record<string, string>;
    readonly caller?: object;
    readonly listed: readonly string[];
    readonly stopped?: object;
    readonly codes?: readonly string[];
  }
  it.each<[string, Case]>([
    [
      "through all proxies of the list",
      {
        from: "10.10.3.21",
        forwarded: `192.0.2.1, ${VISITOR}, ${CDN}`,
        caller: { ip: VISITOR, assurance: "WEAK" },
        listed: ["way-in", "load-balancer", "cdn"],
      },
    ],
    [
      "through the single proxy",
      {
        from: "10.50.0.9",
        forwarded: COLLEAGUE,
        caller: { ip: COLLEAGUE, assurance: "STRONG" },
        listed: ["way-in", "gateway"],
      },
    ],
    [
      "around the outer proxy of the list",
      {
        from: "10.10.3.21",
        forwarded: `192.0.2.1, ${STRANGER}`,
        listed: ["way-in", "load-balancer", "cdn"],
        ...missed("cdn", STRANGER),
      },
    ],
    ["around everything", { from: STRANGER, listed: ["way-in"], ...missed("way-in", STRANGER) }],
    [
      "from the health check of the list's first proxy",
      {
        from: "10.10.3.21",
        headers: { "user-agent": "Health-Check/1" },
        caller: { ip: "10.10.3.21" },
        listed: ["way-in", "load-balancer"],
        stopped: { proxy: "load-balancer", reason: "STARTED_AT_PROXY" },
        codes: ["STARTED_AT_PROXY"],
      },
    ],
    [
      "through two proxies on each way",
      {
        proxies: [wayIn([balancer, cdn], [gateway, at("vpn", "10.60.0.0/16")])],
        from: "10.50.0.9",
        forwarded: `${COLLEAGUE}, 10.60.0.2`,
        caller: { ip: COLLEAGUE },
        listed: ["way-in", "gateway", "vpn"],
      },
    ],
    [
      "with an optional proxy in the list that was skipped",
      {
        proxies: [wayIn([balancer, at("inner", "10.11.0.0/16", false), cdn], gateway)],
        from: "10.10.3.21",
        forwarded: `${VISITOR}, ${CDN}`,
        caller: { ip: VISITOR },
        listed: ["way-in", "load-balancer", "inner", "cdn"],
      },
    ],
    [
      "through a proxy that both ways share, and then a list",
      {
        proxies: [
          balancer,
          wayIn(cdn, [at("shield", "192.0.2.0/25"), at("edge", "198.51.100.128/25")]),
        ],
        from: "10.10.3.21",
        forwarded: `${VISITOR}, 198.51.100.200, 192.0.2.9`,
        caller: { ip: VISITOR },
        listed: ["load-balancer", "way-in", "shield", "edge"],
      },
    ],
    [
      "around the outer step of that list",
      {
        proxies: [
          balancer,
          wayIn(cdn, [at("shield", "192.0.2.0/25"), at("edge", "198.51.100.128/25")]),
        ],
        from: "10.10.3.21",
        forwarded: `${STRANGER}, 192.0.2.9`,
        listed: ["load-balancer", "way-in", "shield", "edge"],
        ...missed("edge", STRANGER),
      },
    ],
    [
      "through what comes after the oneOf, behind the list",
      {
        proxies: [
          wayIn([balancer, at("inner", "10.11.0.0/16")], gateway),
          at("front", "192.0.2.0/25"),
        ],
        from: "10.10.3.21",
        forwarded: `${VISITOR}, 192.0.2.9, 10.11.0.2`,
        caller: { ip: VISITOR },
        listed: ["way-in", "load-balancer", "inner", "front"],
      },
    ],
    [
      "through what comes after the oneOf, behind the single proxy",
      {
        proxies: [
          wayIn([balancer, at("inner", "10.11.0.0/16")], gateway),
          at("front", "192.0.2.0/25"),
        ],
        from: "10.50.0.9",
        forwarded: `${VISITOR}, 192.0.2.9`,
        caller: { ip: VISITOR },
        listed: ["way-in", "gateway", "front"],
      },
    ],
    [
      "with a oneOf inside the list",
      {
        proxies: [
          wayIn(
            [
              balancer,
              oneOf({ name: "cdns", members: [cdn, at("other", "192.0.2.0/25")] }),
              at("front", "192.0.2.128/25"),
            ],
            gateway,
          ),
        ],
        from: "10.10.3.21",
        forwarded: `${VISITOR}, 192.0.2.200, 192.0.2.9`,
        caller: { ip: VISITOR },
        listed: ["way-in", "load-balancer", "cdns", "other", "front"],
      },
    ],
    [
      "from an address that begins both ways",
      {
        proxies: [
          wayIn(
            [balancer, cdn],
            [proxy({ name: "part", trust: ["10.10.3.0/24", "10.70.0.0/16"], reads }), gateway],
          ),
        ],
        from: "10.10.3.21",
        forwarded: `${VISITOR}, ${CDN}`,
        listed: ["way-in"],
        stopped: { proxy: "way-in", reason: "AMBIGUOUS_PROXY" },
        codes: ["AMBIGUOUS_PROXY"],
      },
    ],
  ])("%s", (_, { proxies = settings, from, forwarded, headers, ...expected }) => {
    const result = walkThrough(proxies, {
      connection: tcp(from),
      headers: {
        "x-cdn-client": VISITOR,
        ...(forwarded === undefined ? {} : { "x-forwarded-for": forwarded }),
        ...headers,
      },
    });
    expect(result.caller).toEqual(expected.caller && expect.objectContaining(expected.caller));
    expect(result.listed).toEqual(expected.listed);
    expect(result.stoppedAt).toEqual(expected.stopped);
    expect(result.codes).toEqual(expected.codes ?? []);
  });

  it("names the first proxy of the chosen list, and gives the oneOf that proxy's record", () => {
    const result = walkThrough(settings, {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": `${VISITOR}, ${CDN}`, "x-cdn-client": VISITOR },
    });
    expect(result.views["way-in"]).toEqual({ chosen: "load-balancer" });
    expect(result.records["way-in"]).toMatchObject({ status: "TRUSTED", reported: CDN });
    expect(result.records["cdn"]).toMatchObject({ status: "TRUSTED", reported: VISITOR });
    expect(result.records["gateway"]).toMatchObject({ status: "NOT_TRUSTED" });
  });

  it("tells two ways with the same ranges apart by a secret of each", () => {
    const known = (name: string) =>
      proxy({
        name,
        trust: [
          ipRanges(["10.10.0.0/16"]),
          credential("secret", (input) => input.headers.get("x-secret") === name),
        ],
        reads,
      });
    const proxies = [wayIn([known("public"), cdn], known("internal"))];
    const through = (secret: string, forwarded: string) =>
      walkThrough(proxies, {
        connection: tcp("10.10.3.21"),
        headers: { "x-secret": secret, "x-forwarded-for": forwarded, "x-cdn-client": VISITOR },
      }).caller;
    expect(through("public", CDN)).toMatchObject({ ip: VISITOR, via: "cdn" });
    expect(through("internal", COLLEAGUE)).toMatchObject({ ip: COLLEAGUE, via: "internal" });
  });

  it("begins one way at a Unix socket and the other at an ordinary connection", () => {
    const socket = proxy({
      name: "socket",
      trust: exclusiveConnection("only nginx has access to the socket"),
      reads,
    });
    const proxies = [wayIn([socket, cdn], gateway)];
    const headers = { "x-forwarded-for": `${COLLEAGUE}, ${CDN}`, "x-cdn-client": VISITOR };
    const bySocket = { connection: { kind: ConnectionKind.UNIX_SOCKET }, headers };
    expect(walkThrough(proxies, bySocket).caller).toMatchObject({ ip: VISITOR, via: "cdn" });
    const byAddress = { connection: tcp("10.50.0.9"), headers: { "x-forwarded-for": COLLEAGUE } };
    expect(walkThrough(proxies, byAddress).caller).toMatchObject({ ip: COLLEAGUE, via: "gateway" });
  });
});

describe("a proxy that repeats", () => {
  const VISITOR = "203.0.113.7";
  const FAKED = "192.0.2.1";
  const STRANGER = "198.51.100.4";
  const CDN = "172.68.4.9";
  const reads = { forwardedFor: 1 } as const;
  const pods = {
    name: "cluster",
    trust: ["10.0.0.0/16"],
    reads,
    repeats: true,
    edge: true,
  } as const;
  const cluster = proxy(pods);
  const balancers = proxy({ name: "balancers", trust: ["10.10.0.0/16"], reads, repeats: true });
  const cdn = proxy({ name: "cdn", trust: ["172.64.0.0/13"], reads: { header: "x-cdn-client" } });
  const gateway = proxy({
    name: "gateway",
    trust: credential("secret", (input) => input.headers.get("x-secret") === "right"),
    reads,
  });
  const inner = proxy({ ...pods, name: "inner", required: false });
  const missing = (proxies: readonly unknown[], from: string, forwarded?: string) => ({
    proxies,
    from,
    forwarded,
    stopped: { proxy: "cluster", reason: "REPORT_MISSING" },
    codes: ["REPORT_MISSING"],
  });

  interface Case {
    readonly proxies: readonly unknown[];
    readonly from: string;
    readonly forwarded?: string | undefined;
    readonly headers?: Record<string, string>;
    readonly caller?: object;
    readonly stopped?: object;
    readonly codes?: readonly string[];
  }
  it.each<[string, Case]>([
    ...[1, 2, 3, 5].map((count): [string, Case] => [
      `${count} in a row`,
      {
        proxies: [cluster],
        from: "10.0.9.9",
        forwarded: [
          FAKED,
          VISITOR,
          ...Array.from({ length: count - 1 }, (_, index) => `10.0.5.${index}`),
        ].join(", "),
        caller: { ip: VISITOR, via: "cluster", assurance: "WEAK" },
      },
    ]),
    [
      "two on this machine",
      {
        proxies: [proxy({ ...pods, trust: ["127.0.0.0/8", "::1"] })],
        from: "127.0.0.1",
        forwarded: `${FAKED}, ${VISITOR}, ::1`,
        caller: { ip: VISITOR },
      },
    ],
    [
      "around all of them",
      {
        proxies: [cluster],
        from: STRANGER,
        forwarded: `${FAKED}, 10.0.5.1`,
        caller: { ip: STRANGER, via: "connection" },
        stopped: { proxy: "cluster", reason: "NOT_TRUSTED" },
        codes: ["REQUIRED_PROXY_NOT_TRUSTED"],
      },
    ],
    ["a machine in the ranges that calls the app", missing([cluster], "10.0.7.7")],
    ["the same, through one of them", missing([cluster], "10.0.9.9", "10.0.7.7")],
    [
      "another private proxy, which an edge refuses",
      {
        proxies: [cluster],
        from: "10.0.9.9",
        forwarded: `${VISITOR}, 10.20.0.9, 10.0.5.1`,
        stopped: { proxy: "cluster", reason: "REPORT_INVALID" },
        codes: ["REPORT_INVALID"],
      },
    ],
    [
      "an entry that is no address",
      {
        proxies: [cluster],
        from: "10.0.9.9",
        forwarded: `${VISITOR}, unknown, 10.0.5.1`,
        stopped: { proxy: "cluster", reason: "REPORT_INVALID" },
        codes: ["REPORT_INVALID"],
      },
    ],
    ...["", ", 10.10.0.9", ", 10.10.0.9, 10.10.0.8"].map((between): [string, Case] => [
      `a CDN in front of ${between.split(",").length}`,
      {
        proxies: [balancers, cdn],
        from: "10.10.3.21",
        forwarded: `${FAKED}, ${VISITOR}, ${CDN}${between}`,
        caller: { ip: VISITOR, via: "cdn" },
      },
    ]),
    [
      "around that CDN",
      {
        proxies: [balancers, cdn],
        from: "10.10.3.21",
        forwarded: `${FAKED}, ${STRANGER}, 10.10.0.9`,
        caller: { ip: STRANGER, via: "balancers" },
        stopped: { proxy: "cdn", reason: "NOT_TRUSTED" },
        codes: ["REQUIRED_PROXY_NOT_TRUSTED"],
      },
    ],
    [
      "behind a gateway with a secret",
      {
        proxies: [gateway, inner],
        from: "10.0.9.9",
        headers: { "x-secret": "right" },
        forwarded: `${VISITOR}, 10.0.5.2, 10.0.5.1`,
        caller: { ip: VISITOR, via: "inner" },
      },
    ],
    [
      "that gateway alone",
      {
        proxies: [gateway, inner],
        from: "10.0.9.9",
        headers: { "x-secret": "right" },
        forwarded: `${FAKED}, ${VISITOR}`,
        caller: { ip: VISITOR, via: "gateway", assurance: "STRONG" },
        stopped: { proxy: "inner", reason: "NOT_TRUSTED" },
      },
    ],
    [
      "in a list of a oneOf",
      {
        proxies: [oneOf({ name: "way-in", members: [[balancers, cdn], cluster] })],
        from: "10.10.3.21",
        forwarded: `${VISITOR}, ${CDN}, 10.10.0.9`,
        caller: { ip: VISITOR, via: "cdn" },
      },
    ],
    [
      "its own health check",
      {
        proxies: [
          proxy({ ...pods, edge: undefined, healthCheck: { userAgent: "Health-Check/1" } }),
        ],
        from: "10.0.9.9",
        headers: { "user-agent": "Health-Check/1" },
        caller: { ip: "10.0.9.9", infrastructure: true },
        stopped: { proxy: "cluster", reason: "STARTED_AT_PROXY" },
        codes: ["STARTED_AT_PROXY"],
      },
    ],
  ])("%s", (_, { proxies, from, forwarded, headers, ...expected }) => {
    const result = walkThrough(proxies, {
      connection: tcp(from),
      headers: {
        "x-cdn-client": VISITOR,
        ...(forwarded === undefined ? {} : { "x-forwarded-for": forwarded }),
        ...headers,
      },
    });
    expect(result.caller).toEqual(expected.caller && expect.objectContaining(expected.caller));
    expect(result.stoppedAt).toEqual(expected.stopped);
    expect(result.codes).toEqual(expected.codes ?? []);
  });

  it("is strong only when the app says that nothing else has an address there", () => {
    const strong = proxy({ ...pods, treatAsStrong: "only our proxies are in this network" });
    const input = {
      connection: tcp("10.0.9.9"),
      headers: { "x-forwarded-for": `${VISITOR}, 10.0.5.1` },
    };
    expect(walkThrough([cluster], input).caller?.assurance).toBe("WEAK");
    expect(walkThrough([strong], input).caller?.assurance).toBe("STRONG");
  });

  it("counts what its read says about each of them, and views what they all added", () => {
    const watched = defineProxy({
      name: "cluster",
      trust: ["10.0.0.0/16"],
      reads: { forwardedFor: 1 },
      repeats: true,
      anomalies: { OLD_PROXY: AnomalyClass.INTEGRITY, SLOW_PROXY: AnomalyClass.INFO },
      read: (at) => {
        const report = at.forwardedFor(1);
        if (report.address === "10.0.5.1") at.notFullyTrusted("OLD_PROXY");
        if (report.address === "10.0.5.2") at.anomaly("SLOW_PROXY");
        return report;
      },
      view: (at) => ({ report: at.report, passed: at.passedForwardedFor() }),
    });
    const through = (forwarded: string) =>
      walkThrough([watched], {
        connection: tcp("10.0.9.9"),
        headers: { "x-forwarded-for": forwarded },
      });
    const objected = through(`${FAKED}, ${VISITOR}, 10.0.5.2, 10.0.5.1`);
    expect(objected.fullyTrusted).toBe(false);
    expect(objected.codes).toEqual(["OLD_PROXY", "SLOW_PROXY"]);
    expect(objected.records["cluster"]).toMatchObject({ reported: VISITOR, times: 3 });
    expect(objected.views["cluster"]).toEqual({
      report: VISITOR,
      passed: ["10.0.5.1", "10.0.5.2", VISITOR],
    });
    expect(objected.cursor).toBe(3);
    expect(through(`${VISITOR}, 10.0.5.2`)).toMatchObject({
      fullyTrusted: true,
      codes: ["SLOW_PROXY"],
    });
  });
});

describe("an anomaly a proxy's check raises", () => {
  const watchful = (passes: boolean) =>
    defineProxy({
      name: "watchful",
      reads: { headers: ["x-watchful"] },
      anomalies: { "odd-connection": AnomalyClass.SUSPICIOUS },
      trust: (at) => {
        at.anomaly("odd-connection");
        return passes ? at.inRanges(LB) : undefined;
      },
      read: (at) => at.header("x-watchful"),
    });
  const other = proxy({ name: "other", trust: ["151.101.0.0/16"], reads: { header: "x-other" } });

  it.each([
    ["the check passes", watchful(true), "203.0.113.7"],
    ["the check fails", watchful(false), "10.10.3.21"],
    [
      "the check of a oneOf's member passes",
      oneOf({ name: "front", members: [watchful(true), other] }),
      "203.0.113.7",
    ],
  ])("is in the result, under the proxy's own name, when %s", (_, front, ip) => {
    const result = walkThrough([front], {
      connection: tcp("10.10.3.21"),
      headers: { "x-watchful": "203.0.113.7" },
    });
    expect(result.caller?.ip).toBe(ip);
    expect(result.anomalies).toContainEqual({
      code: "odd-connection",
      class: "SUSPICIOUS",
      concern: { proxy: "watchful" },
    });
  });
});

describe("the assurance of the caller", () => {
  const token = credential("token", (input) => input.headers.get("x-edge-token") === "s3cret");

  it("is strong on an exclusive set and weak on a shared one", () => {
    const input = { connection: tcp("10.10.3.21"), headers: { "x-forwarded-for": "203.0.113.7" } };
    expect(walkThrough([loadBalancer({ trust: LB })], input).caller).toMatchObject({
      ip: "203.0.113.7",
      assurance: "STRONG",
    });
    expect(walkThrough([loadBalancer({ trust: sharedLb })], input).caller?.assurance).toBe("WEAK");
    expect(walkThrough([loadBalancer({ trust: ["10.10.0.0/16"] })], input).caller?.assurance).toBe(
      "WEAK",
    );
  });

  it("is strong on a credential, and on a list takes the strongest part", () => {
    const input = {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": "203.0.113.7", "x-edge-token": "s3cret" },
    };
    const strong = { ip: "203.0.113.7", assurance: "STRONG" };
    expect(walkThrough([loadBalancer({ trust: token })], input).caller).toMatchObject(strong);
    expect(walkThrough([loadBalancer({ trust: [sharedLb, token] })], input).caller).toMatchObject(
      strong,
    );
    const wrongToken = { ...input, headers: { ...input.headers, "x-edge-token": "guess" } };
    expect(
      walkThrough([loadBalancer({ trust: [sharedLb, token] })], wrongToken).stoppedAt?.reason,
    ).toBe("NOT_TRUSTED");
    const outside = { ...input, connection: tcp("198.51.100.1") };
    expect(
      walkThrough([loadBalancer({ trust: [sharedLb, token] })], outside).stoppedAt?.reason,
    ).toBe("NOT_TRUSTED");
  });

  it("is strong with treatAsStrong", () => {
    const input = { connection: tcp("10.10.3.21"), headers: { "x-forwarded-for": "203.0.113.7" } };
    expect(
      walkThrough([loadBalancer({ trust: sharedLb, treatAsStrong: "the security group" })], input)
        .caller,
    ).toMatchObject({ ip: "203.0.113.7", assurance: "STRONG" });
  });

  it("is the weakest assurance on the path", () => {
    const cdn = proxy({
      name: "cdn",
      trust: ["172.68.0.0/16"],
      reads: { header: "x-cdn-client" },
    });
    const result = walkThrough([loadBalancer({ trust: LB }), cdn], {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": "172.68.4.9", "x-cdn-client": "203.0.113.7" },
    });
    expect(result.records["load-balancer"]?.assurance).toBe("STRONG");
    expect(result.records["cdn"]?.assurance).toBe("WEAK");
    expect(result.caller?.assurance).toBe("WEAK");
  });
});

describe("the proxy after an optional one that the request didn't come through", () => {
  const VISITOR = "203.0.113.7";
  const STRANGER = "198.51.100.4";
  const BALANCER = "10.10.3.21";
  const reads = { forwardedFor: 1 } as const;
  const optional = (options: object = {}) =>
    proxy({ name: "inner", trust: ["127.0.0.1"], reads, required: false, ...options });
  const balancer = (options: object = {}) => loadBalancer({ trust: ["10.10.0.0/16"], ...options });
  const visitorBy = (via: string, assurance = "WEAK") => ({ ip: VISITOR, via, assurance });
  const strangerBy = { ip: STRANGER, via: "connection", assurance: "STRONG" };
  const proxyProtocol = (address: string) => ({
    kind: ConnectionKind.PROXY_PROTOCOL,
    address,
    source: "192.0.2.1",
  });
  const platform = { kind: ConnectionKind.PLATFORM, name: "host", address: STRANGER } as const;
  const socket = { kind: ConnectionKind.UNIX_SOCKET } as const;
  const token = credential("token", (input) => input.headers.get("x-token") === "secret");
  const fails = () => {
    throw new Error("broken");
  };
  const byPromise = defineProxy({
    name: "host",
    trust: (at) => at.exclusiveConnection(),
    reads,
    read: (at) => at.forwardedFor(1),
  });
  const members = [
    proxy({ name: "a", trust: ["127.0.0.1"], reads }),
    proxy({ name: "b", trust: ["127.0.0.2"], reads }),
  ] as const;
  const group = oneOf({ name: "inner", members, required: false });

  interface Case {
    readonly proxies: readonly unknown[];
    readonly connection: unknown;
    readonly headers?: Record<string, string>;
    readonly caller?: object;
    readonly stoppedAt?: object;
    readonly codes?: readonly string[];
  }
  const forwarded = { "x-forwarded-for": VISITOR };
  const missed = {
    caller: strangerBy,
    stoppedAt: { proxy: "load-balancer", reason: "NOT_TRUSTED" },
    codes: ["REQUIRED_PROXY_NOT_TRUSTED"],
  };
  it.each<[string, Case]>([
    [
      "is checked with the connection's address",
      {
        proxies: [optional(), balancer()],
        connection: tcp(BALANCER),
        headers: forwarded,
        caller: visitorBy("load-balancer"),
      },
    ],
    [
      "has its health check recognised",
      {
        proxies: [optional(), balancer()],
        connection: tcp(BALANCER),
        headers: { "user-agent": "Health-Check/1" },
        caller: { ip: BALANCER, infrastructure: true },
        stoppedAt: { proxy: "load-balancer", reason: "STARTED_AT_PROXY" },
        codes: ["STARTED_AT_PROXY"],
      },
    ],
    [
      "has no health check when the first one was used",
      {
        proxies: [optional(), balancer()],
        connection: tcp("127.0.0.1"),
        headers: { "user-agent": "Health-Check/1", "x-forwarded-for": BALANCER },
        stoppedAt: { proxy: "load-balancer", reason: "REPORT_MISSING" },
        codes: ["REPORT_MISSING"],
      },
    ],
    [
      "may promise that nothing else connects, on a platform",
      {
        proxies: [optional(), byPromise],
        connection: platform,
        headers: forwarded,
        caller: visitorBy("host"),
      },
    ],
    [
      "isn't trusted by such a promise on an ordinary connection",
      {
        proxies: [optional(), byPromise],
        connection: tcp(STRANGER),
        headers: forwarded,
        ...missed,
        stoppedAt: { proxy: "host", reason: "NOT_TRUSTED" },
      },
    ],
    [
      "is known by its secret on a Unix socket",
      {
        proxies: [optional(), proxy({ name: "gateway", trust: token, reads })],
        connection: socket,
        headers: { ...forwarded, "x-token": "secret" },
        caller: visitorBy("gateway", "STRONG"),
      },
    ],
    [
      "gives nothing on a Unix socket without the secret",
      {
        proxies: [optional(), proxy({ name: "gateway", trust: token, reads })],
        connection: socket,
        headers: forwarded,
        stoppedAt: { proxy: "connection", reason: "NO_CONNECTION" },
      },
    ],
    [
      "is used when the first one reads the PROXY protocol and wasn't",
      {
        proxies: [optional({ reads: { proxyProtocol: true } }), balancer()],
        connection: tcp(BALANCER),
        headers: forwarded,
        caller: visitorBy("load-balancer"),
      },
    ],
    [
      "doesn't hide a PROXY header that it can't have written",
      {
        proxies: [optional({ reads: { proxyProtocol: true } }), balancer()],
        connection: proxyProtocol(BALANCER),
        headers: forwarded,
        stoppedAt: { proxy: "connection", reason: "NOT_TRUSTED" },
        codes: ["PROXY_HEADER_UNREAD"],
      },
    ],
    [
      "is missed when a stranger writes a PROXY header",
      {
        proxies: [optional({ reads: { proxyProtocol: true } }), balancer()],
        connection: proxyProtocol(STRANGER),
        headers: forwarded,
        ...missed,
      },
    ],
    [
      "follows a oneOf that was used",
      {
        proxies: [group, balancer()],
        connection: tcp("127.0.0.2"),
        headers: { "x-forwarded-for": `${VISITOR}, ${BALANCER}` },
        caller: visitorBy("load-balancer"),
      },
    ],
    [
      "follows a oneOf that wasn't",
      {
        proxies: [group, balancer()],
        connection: tcp(BALANCER),
        headers: forwarded,
        caller: visitorBy("load-balancer"),
      },
    ],
    [
      "is missed after a oneOf that wasn't used",
      { proxies: [group, balancer()], connection: tcp(STRANGER), headers: forwarded, ...missed },
    ],
    [
      "isn't reached when the check of the first one throws",
      {
        proxies: [optional({ trust: credential("own", fails) }), balancer()],
        connection: tcp(BALANCER),
        headers: forwarded,
        caller: { ip: BALANCER },
        stoppedAt: { proxy: "inner", reason: "NOT_TRUSTED" },
        codes: ["TRUST_CHECK_ERROR", "REQUIRED_PROXY_NOT_TRUSTED"],
      },
    ],
    [
      "is checked when a function says that the first one isn't required",
      {
        proxies: [optional({ required: () => false }), balancer()],
        connection: tcp(BALANCER),
        headers: forwarded,
        caller: visitorBy("load-balancer"),
      },
    ],
    [
      "isn't reached when a function says that the first one is required",
      {
        proxies: [optional({ required: () => true }), balancer()],
        connection: tcp(BALANCER),
        headers: forwarded,
        caller: { ip: BALANCER },
        stoppedAt: { proxy: "inner", reason: "NOT_TRUSTED" },
        codes: ["REQUIRED_PROXY_NOT_TRUSTED"],
      },
    ],
    [
      "isn't there: the last optional one is named",
      {
        proxies: [optional(), balancer({ required: false })],
        connection: tcp(STRANGER),
        caller: strangerBy,
        stoppedAt: { proxy: "load-balancer", reason: "NOT_TRUSTED" },
      },
    ],
  ])("%s", (_, { proxies, connection, headers = {}, caller, stoppedAt, codes = [] }) => {
    const result = walkThrough(proxies, { connection, headers });
    expect(result.caller).toEqual(caller && expect.objectContaining(caller));
    expect(result.stoppedAt).toEqual(stoppedAt);
    expect(result.codes).toEqual(codes);
  });

  it("asks a required function once, and tells each check whether the connection is its own", () => {
    const required = vi.fn(() => false);
    const isFirst: boolean[] = [];
    const watchful = defineProxy({
      name: "watchful",
      trust: (at) => {
        isFirst.push(at.isFirst);
        return undefined;
      },
      reads,
      required: false,
      read: (at) => at.forwardedFor(1),
    });
    const chain = [optional({ required }), watchful];
    walkThrough(chain, { connection: tcp(STRANGER) });
    expect(required).toHaveBeenCalledTimes(1);
    walkThrough(chain, { connection: tcp("127.0.0.1"), headers: forwarded });
    expect(isFirst).toEqual([true, false]);
  });

  it("keeps the record of the one that wasn't used, and gives a oneOf no chosen member", () => {
    const result = walkThrough([group, balancer()], {
      connection: tcp(BALANCER),
      headers: forwarded,
    });
    expect(result.listed).toEqual(["inner", "load-balancer"]);
    expect(result.records["inner"]).toMatchObject({ status: "NOT_TRUSTED", reason: "NOT_TRUSTED" });
    expect(result.views["inner"]).toBeUndefined();
    expect(result.fullyTrusted).toBe(true);
  });
});

describe("a header of an optional proxy that the request didn't come through", () => {
  const MISSING_RANGE = "104.16.0.9";
  const STRANGER = "198.51.100.4";
  const VISITOR = "203.0.113.7";
  const written = { "cf-connecting-ip": VISITOR };
  const cdn = (options: object = {}) =>
    proxy({
      name: "cdn",
      trust: ["172.64.0.0/13"],
      reads: { header: "cf-connecting-ip" },
      required: false,
      ...options,
    });
  const balancer = proxy({ name: "load-balancer", trust: LB, reads: { forwardedFor: 1 } });
  const other = proxy({ name: "other", trust: ["151.101.0.0/16"], reads: { header: "x-other" } });
  const member = proxy({
    name: "member",
    trust: ["172.64.0.0/13"],
    reads: { header: "cf-connecting-ip" },
  });
  const fails = () => {
    throw new Error("broken");
  };

  interface Case {
    readonly proxies: readonly unknown[];
    readonly from: string;
    readonly headers: Record<string, string>;
    /** The proxies that the anomalies name. */
    readonly names: readonly string[];
    readonly client: string;
  }
  it.each<[string, Case]>([
    [
      "a range is missing",
      {
        proxies: [cdn()],
        from: MISSING_RANGE,
        headers: written,
        names: ["cdn"],
        client: MISSING_RANGE,
      },
    ],
    [
      "a stranger wrote it",
      { proxies: [cdn()], from: STRANGER, headers: written, names: ["cdn"], client: STRANGER },
    ],
    [
      "a function says that it isn't required",
      {
        proxies: [cdn({ required: () => false })],
        from: STRANGER,
        headers: written,
        names: ["cdn"],
        client: STRANGER,
      },
    ],
    [
      "behind a load balancer",
      {
        proxies: [balancer, cdn()],
        from: "10.10.3.21",
        headers: { ...written, "x-forwarded-for": `${VISITOR}, ${MISSING_RANGE}` },
        names: ["cdn"],
        client: MISSING_RANGE,
      },
    ],
    [
      "in a oneOf, by the member that reads it",
      {
        proxies: [oneOf({ name: "front", members: [other, member], required: false })],
        from: MISSING_RANGE,
        headers: written,
        names: ["member"],
        client: MISSING_RANGE,
      },
    ],
    [
      "in a oneOf, by the second proxy of a list",
      {
        proxies: [oneOf({ name: "front", members: [[balancer, member], other], required: false })],
        from: STRANGER,
        headers: written,
        names: ["member"],
        client: STRANGER,
      },
    ],
    [
      "before one that was used",
      {
        proxies: [
          cdn({ reads: { header: "cf-connecting-ip", appendsForwardedFor: false } }),
          balancer,
        ],
        from: "10.10.3.21",
        headers: { ...written, "x-forwarded-for": VISITOR },
        names: ["cdn"],
        client: VISITOR,
      },
    ],
    [
      "not when another one that was used writes it too",
      {
        proxies: [cdn({ name: "tunnel", trust: ["127.0.0.1"] }), cdn({ required: true })],
        from: "172.68.4.9",
        headers: written,
        names: [],
        client: VISITOR,
      },
    ],
    [
      "not for a visitor who came directly",
      { proxies: [cdn()], from: STRANGER, headers: {}, names: [], client: STRANGER },
    ],
    [
      "not for a visitor who came through it",
      { proxies: [cdn()], from: "172.68.4.9", headers: written, names: [], client: VISITOR },
    ],
    ...["x-real-ip", "x-client-ip", "true-client-ip"].map((header): [string, Case] => [
      `not for a header that several products write, ${header}`,
      {
        proxies: [cdn({ reads: { header } })],
        from: STRANGER,
        headers: { [header]: VISITOR },
        names: [],
        client: STRANGER,
      },
    ]),
    [
      "not for X-Forwarded-For",
      {
        proxies: [cdn({ reads: { forwardedFor: 1 } })],
        from: STRANGER,
        headers: { "x-forwarded-for": VISITOR },
        names: [],
        client: STRANGER,
      },
    ],
  ])("is reported, and the address stays: %s", (_, { proxies, from, headers, names, client }) => {
    const result = walkThrough(proxies, { connection: tcp(from), headers });
    expect(result.anomalies).toEqual(
      names.map((name) => ({
        code: "HEADER_WITHOUT_ITS_PROXY",
        class: "INTEGRITY",
        concern: { proxy: name },
      })),
    );
    expect(result.caller?.ip).toBe(client);
    expect(result.fullyTrusted).toBe(true);
  });

  it("costs nobody their address when the headers can't be read", () => {
    const get = () => {
      throw new Error("broken");
    };
    const who = new Hopwalk({ proxies: [cdn()], onWarning: () => undefined }).resolve({
      connection: tcp(STRANGER),
      headers: { get },
    });
    expect(who.clientWith({ minimumAssurance: Assurance.STRONG })?.ip).toBe(STRANGER);
    expect(who.anomalies).toEqual([]);
  });

  it("isn't reported beside a reason that says more", () => {
    const from = (options: object) =>
      walkThrough([cdn(options)], { connection: tcp(STRANGER), headers: written }).codes;
    expect(from({ required: true })).toEqual(["REQUIRED_PROXY_NOT_TRUSTED"]);
    const tunnelFirst = walkThrough([cdn({ name: "tunnel" }), cdn({ required: true })], {
      connection: tcp(STRANGER),
      headers: written,
    });
    expect(tunnelFirst.codes).toEqual(["REQUIRED_PROXY_NOT_TRUSTED"]);
    expect(from({ trust: credential("token", fails) })).toEqual([
      "TRUST_CHECK_ERROR",
      "REQUIRED_PROXY_NOT_TRUSTED",
    ]);
  });
});

describe("a proxy that the settings don't name", () => {
  const balancer = proxy({ name: "lb", trust: LB, reads: { forwardedFor: 1 } });
  const second = proxy({
    name: "second",
    trust: ipRanges(["10.10.0.9"], { exclusive: "only the second proxy has this address" }),
    reads: { forwardedFor: 1 },
  });
  const cdn = {
    name: "cdn",
    trust: ["104.16.0.0/16"],
    reads: { header: "cf-connecting-ip" },
  } as const;
  const both = proxy({ name: "nginx", trust: LB, reads: { header: "x-real-ip" } });
  const byHeader = proxy({
    name: "nginx",
    trust: LB,
    reads: { header: "x-real-ip", appendsForwardedFor: false },
  });
  const forwards = proxy({ name: "forwards", trust: LB, reads: { forwarded: 1 } });
  const inner = proxy({
    name: "inner",
    trust: ipRanges(["10.20.0.0/16"], { exclusive: "only it has these addresses" }),
    reads: { header: "x-inner" },
  });
  const edge = proxy({
    name: "edge",
    trust: ipRanges(["198.51.100.10/32"]),
    reads: { header: "x-edge" },
    treatAsStrong: "the edge signs every request",
  });

  it.each([
    ["nginx on this machine, a visitor", [], "127.0.0.1", "203.0.113.7", "WEAK"],
    ["nginx on this machine, a visitor from the office", [], "127.0.0.1", "10.50.1.1", "WEAK"],
    ["a proxy on another machine", [], "10.0.0.5", "203.0.113.7", "WEAK"],
    ["a proxy that connects over IPv6", [], "fd00::5", "2001:db8::7", "WEAK"],
    ["a proxy that writes ports", [], "10.0.0.5", "203.0.113.7:4711", "WEAK"],
    ["a visitor who writes one", [], "198.51.100.4", "203.0.113.7", "STRONG"],
    ["curl on this machine", [], "127.0.0.1", undefined, "STRONG"],
    ["a development server that adds its own", [], "127.0.0.1", "::1", "STRONG"],
    ["a machine inside that calls directly", [], "10.0.0.8", undefined, "STRONG"],
    ["the office behind a company proxy", [], "10.0.0.5", "10.50.1.1", "STRONG"],
    ["an entry that is no address", [], "10.0.0.5", "unknown", "STRONG"],
    ["two in a row", [], "172.18.0.2", "203.0.113.7, 10.10.3.21", "WEAK"],
    ["two in a row on this machine", [], "127.0.0.1", "203.0.113.7, ::1", "WEAK"],
    ["the same, a visitor from the office", [], "127.0.0.1", "10.50.1.1, ::1", "WEAK"],
    ["three in a row", [], "10.0.0.5", "203.0.113.7, 10.1.0.1, 192.168.4.2", "WEAK"],
    [
      "two behind a named one",
      [balancer],
      "10.10.3.21",
      "203.0.113.7, 10.20.0.9, 10.30.0.9",
      "WEAK",
    ],
    ["the office, by two machines inside", [], "10.0.0.5", "10.50.1.1, 10.60.0.2", "STRONG"],
    [
      "the office behind a forward proxy, by proxy",
      [balancer],
      "10.10.3.21",
      "192.168.1.20, 10.50.1.1",
      "STRONG",
    ],
    [
      "nothing beyond an entry that is no address",
      [],
      "10.0.0.5",
      "203.0.113.7, unknown, 10.60.0.2",
      "STRONG",
    ],
    ["a second one", [balancer], "10.10.3.21", "203.0.113.7, 10.20.0.9", "WEAK"],
    ["a third one", [balancer, second], "10.10.3.21", "203.0.113.7, 10.20.0.9, 10.10.0.9", "WEAK"],
    [
      "one before an optional CDN",
      [balancer, proxy({ ...cdn, required: false })],
      "10.10.3.21",
      "203.0.113.7, 10.20.0.9",
      "WEAK",
    ],
    [
      "one before a oneOf",
      [balancer, oneOf({ name: "front", members: [proxy(cdn), second], required: false })],
      "10.10.3.21",
      "203.0.113.7, 10.20.0.9",
      "WEAK",
    ],
    [
      "a visitor who writes one, by proxy",
      [balancer],
      "10.10.3.21",
      "192.0.2.1, 203.0.113.7",
      "STRONG",
    ],
    ["a machine inside that calls by proxy", [balancer], "10.10.3.21", "10.10.5.7", "STRONG"],
    ["one in front of a proxy read by header", [byHeader], "10.10.3.21", "203.0.113.7", "WEAK"],
    [
      "one in front of a header that repeats it",
      [both],
      "10.10.3.21",
      "203.0.113.7, 10.20.0.9",
      "WEAK",
    ],
    [
      "the same, repeated several times",
      [both],
      "10.10.3.21",
      "203.0.113.7, 10.20.0.9, 10.20.0.9,10.20.0.9",
      "WEAK",
    ],
    [
      "the same, in another spelling",
      [both],
      "10.10.3.21",
      "203.0.113.7, ::ffff:10.20.0.9",
      "WEAK",
    ],
    ["two on this machine", [], "127.0.0.1", "203.0.113.7, 127.0.0.1", "WEAK"],
    [
      "a private visitor who comes twice",
      [balancer],
      "10.10.3.21",
      "10.50.1.1, 10.50.1.1",
      "STRONG",
    ],
    ["the same, read by header", [both], "10.10.3.21", "10.20.0.9, 10.20.0.9", "STRONG"],
    [
      "the office, by a proxy that also writes its own address",
      [edge],
      "198.51.100.10",
      "10.50.1.1, 198.51.100.10",
      "STRONG",
    ],
    [
      "the office, by named proxies whose addresses are in the header",
      [both, inner, edge],
      "10.10.3.21",
      "10.50.1.1, 198.51.100.10, 10.20.0.9",
      "STRONG",
    ],
    [
      "one before the outermost of them",
      [both, inner, edge],
      "10.10.3.21",
      "203.0.113.7, 10.50.1.1, 198.51.100.10, 10.20.0.9",
      "WEAK",
    ],
  ])(
    "makes the address weak only where one is missing: %s",
    (_, proxies, address, header, expected) => {
      const result = walkThrough(proxies, {
        connection: { kind: ConnectionKind.TCP, address },
        headers: {
          "x-real-ip": "10.20.0.9",
          "x-inner": "198.51.100.10",
          "x-edge": "10.50.1.1",
          ...(header === undefined ? {} : { "x-forwarded-for": header }),
        },
      });
      expect(result.caller?.assurance).toBe(expected);
      expect(result.fullyTrusted).toBe(true);
      expect(result.warned).toEqual(expected === "WEAK" ? ["PROXY_NOT_IN_SETTINGS"] : []);
    },
  );

  it.each([
    ["within them", 31, "WEAK"],
    ["beyond them", 32, "STRONG"],
  ])(
    "looks at the last 32 addresses at most, so a long header costs little: %s",
    (_, inside, expected) => {
      const between = Array.from({ length: inside }, (_unused, index) => `10.1.0.${index % 3}`);
      const result = walkThrough([], {
        connection: tcp("10.0.0.5"),
        headers: { "x-forwarded-for": ["203.0.113.7", ...between].join(", ") },
      });
      expect(result.caller?.assurance).toBe(expected);
    },
  );

  it.each([
    ["no proxy, and a visitor", [], "10.0.0.5", "for=203.0.113.7", "WEAK"],
    ["no proxy, and two in a row", [], "10.0.0.5", "for=203.0.113.7, for=10.1.0.1:80", "WEAK"],
    ["no proxy, and the office", [], "10.0.0.5", "for=10.50.1.1", "STRONG"],
    ["no proxy, and a hidden name", [], "10.0.0.5", "for=203.0.113.7, for=_a1", "STRONG"],
    ["no proxy, and a visitor who writes one", [], "198.51.100.4", "for=203.0.113.7", "STRONG"],
    ["one more behind it", [forwards], "10.10.3.21", "for=203.0.113.7, for=10.30.0.9", "WEAK"],
    ["the visitor alone", [forwards], "10.10.3.21", "for=10.30.0.9", "STRONG"],
  ])("is noticed from Forwarded too: %s", (_, proxies, address, forwarded, expected) => {
    const result = walkThrough(proxies, { connection: tcp(address), headers: { forwarded } });
    expect(result.caller?.assurance).toBe(expected);
    expect(result.warned).toEqual(expected === "WEAK" ? ["PROXY_NOT_IN_SETTINGS"] : []);
  });

  it.each<[string, readonly string[], string | undefined]>([
    ["nobody when Forwarded can't be read, since it may show one", ["forwarded"], undefined],
    ["the address when only Host can't, which no Forwarded came with", ["host"], "10.0.0.5"],
  ])("gives %s", (_, unreadable, expected) => {
    const get = (name: string) => {
      if (unreadable.includes(name)) throw new Error("two spellings");
      return null;
    };
    const result = walkThrough([], { connection: tcp("10.0.0.5"), headers: { get } });
    expect(result.caller?.ip).toBe(expected);
    expect(result.stoppedAt?.reason).toBe(expected === undefined ? "INTERNAL_ERROR" : undefined);
  });

  it("leaves the address of a machine that the read recognised as it is", () => {
    const monitored = defineProxy({
      name: "lb",
      trust: LB,
      reads: { forwardedFor: 1 },
      read: (at) => at.infrastructure(at.forwardedFor(1)),
    });
    const result = walkThrough([monitored], {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": "203.0.113.7, 10.20.0.9" },
    });
    expect(result.caller).toMatchObject({ assurance: "STRONG", infrastructure: true });
    expect(result.warned).toEqual([]);
  });

  it("leaves the address as it is after a stop at a required proxy, which clientWith refuses anyway", () => {
    const result = walkThrough([balancer], {
      connection: { kind: ConnectionKind.TCP, address: "127.0.0.1" },
      headers: { "x-forwarded-for": "203.0.113.7" },
    });
    expect(result.fullyTrusted).toBe(false);
    expect(result.caller?.assurance).toBe("STRONG");
    expect(result.warned).toEqual([]);
  });
});

describe("the X-Forwarded-For cursor", () => {
  it("starts after the entries a platform says it appended", () => {
    const front = proxy({
      name: "front",
      trust: ["198.51.100.0/24"],
      reads: { forwardedFor: 1 },
    });
    const through = (forwardedFor: number | undefined, header: string) =>
      walkThrough([front], {
        connection: {
          kind: ConnectionKind.PLATFORM,
          name: "aws-lambda",
          address: "198.51.100.5",
          forwardedFor,
        },
        headers: { "x-forwarded-for": header },
      });
    const both = "1.1.1.1, 203.0.113.7, 198.51.100.5";
    expect(through(1, both).caller).toMatchObject({ ip: "203.0.113.7", via: "front" });
    expect(through(undefined, both).caller).toMatchObject({ ip: "198.51.100.5", via: "front" });
    expect(through(1, "198.51.100.5").stoppedAt).toEqual({
      proxy: "front",
      reason: "REPORT_MISSING",
    });
  });

  it("moves by each proxy's declared entries, whatever its read called", () => {
    const nearest = defineProxy({
      name: "nearest",
      reads: { headers: ["x-nearest"], forwardedFor: 1 },
      trust: ipRanges(["10.0.0.0/8"]),
      read: (at) => at.header("x-nearest"),
    });
    const next = proxy({
      name: "next",
      trust: ["198.51.100.0/24"],
      reads: { forwardedFor: 1 },
    });
    const result = walkThrough([nearest, next], {
      connection: tcp("10.0.0.1"),
      headers: {
        "x-nearest": "198.51.100.5",
        "x-forwarded-for": "203.0.113.7, 198.51.100.200, 10.9.9.9",
      },
    });
    expect(result.caller).toMatchObject({ ip: "198.51.100.200", via: "next" });
    expect(result.cursor).toBe(2);
  });

  it("is a cursor of its own for Forwarded", () => {
    const at = (name: string, trust: string, reads: object) =>
      proxy({ name, trust: [trust], reads } as never);
    const proxies = [
      at("nearest", "10.1.0.0/16", { forwarded: 1, appendsForwardedFor: false }),
      at("second", "10.2.0.0/16", { forwardedFor: 1, appendsForwarded: false }),
      at("third", "10.3.0.0/16", { forwarded: 2, appendsForwardedFor: false }),
      at("last", "10.4.0.0/16", { forwardedFor: 1 }),
    ];
    const result = walkThrough(proxies, {
      connection: tcp("10.1.0.1"),
      headers: {
        forwarded: "for=192.0.2.1, for=10.4.0.4, for=10.9.9.9, for=10.2.0.2",
        "x-forwarded-for": "192.0.2.1, 203.0.113.7, 10.3.0.3",
      },
    });
    expect(result.caller).toMatchObject({ ip: "203.0.113.7", via: "last" });
    expect(result.warned).toEqual([]);
  });

  it("reads the leftmost of the entries a proxy appended", () => {
    const google = proxy({
      name: "google-lb",
      trust: ["35.191.0.0/16", "130.211.0.0/22"],
      reads: { forwardedFor: 2 },
    });
    const result = walkThrough([google], {
      connection: tcp("35.191.1.1"),
      headers: { "x-forwarded-for": "198.51.100.66, 203.0.113.7, 34.120.0.1" },
    });
    expect(result.caller).toEqual({
      ip: "203.0.113.7",
      via: "google-lb",
      assurance: "WEAK",
      infrastructure: false,
    });
  });

  it("never reads a forged leftmost entry and raises nothing for it (advisory class: a forged leftmost entry)", () => {
    const result = walkThrough([loadBalancer({ trust: LB })], {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": "1.1.1.1, 203.0.113.7" },
    });
    expect(result.caller?.ip).toBe("203.0.113.7");
    expect(result.codes).toEqual([]);
  });

  it("is one value across lines: two lines join in order", () => {
    const result = walkThrough([loadBalancer({ trust: LB })], {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": ["198.51.100.66", "203.0.113.7"] },
    });
    expect(result.caller?.ip).toBe("203.0.113.7");
  });
});

describe("what a report may be, by where it came from", () => {
  it("allows a proxy to report a private address and refuses it from an edge", () => {
    const inner = proxy({
      name: "inner",
      trust: ["10.0.0.0/8"],
      reads: { header: "x-inner" },
    });
    const input = { connection: tcp("10.0.0.1"), headers: { "x-inner": "192.168.1.4" } };
    expect(walkThrough([inner], input).caller?.ip).toBe("192.168.1.4");
    const edge = proxy({
      name: "inner",
      trust: ["10.0.0.0/8"],
      reads: { header: "x-inner" },
      edge: true,
    });
    expect(walkThrough([edge], input).stoppedAt).toEqual({
      proxy: "inner",
      reason: "REPORT_INVALID",
    });
    const office = proxy({
      name: "inner",
      trust: ["10.0.0.0/8"],
      reads: { header: "x-inner" },
      edge: { allowPrivate: true },
    });
    expect(walkThrough([office], input).caller?.ip).toBe("192.168.1.4");
    expect(
      walkThrough([office], { ...input, headers: { "x-inner": "127.0.0.1" } }).caller?.ip,
    ).toBe("127.0.0.1");
  });

  it("refuses NAT64, multicast and Class E from any proxy, and allows 6to4 from an edge", () => {
    const edge = proxy({
      name: "edge",
      trust: ["10.0.0.0/8"],
      reads: { header: "x-edge" },
      edge: true,
    });
    const read = (value: string) =>
      walkThrough([edge], { connection: tcp("10.0.0.1"), headers: { "x-edge": value } });
    expect(read("64:ff9b::cb00:7107").stoppedAt?.reason).toBe("REPORT_INVALID");
    expect(read("224.0.0.1").stoppedAt?.reason).toBe("REPORT_INVALID");
    expect(read("240.0.0.1").stoppedAt?.reason).toBe("REPORT_INVALID");
    expect(read("2002:cb00:7107::1").caller?.ip).toBe("2002:cb00:7107::1");
  });
});

describe("a PROXY connection through oneOf at the first position", () => {
  it("raises PROXY_HEADER_UNREAD when the chosen member does not read the PROXY header", () => {
    const nlb = proxy({
      name: "nlb",
      trust: ["10.20.0.0/16"],
      reads: { proxyProtocol: true },
    });
    const nginx = proxy({
      name: "nginx",
      trust: ["10.30.0.0/16"],
      reads: { forwardedFor: 1 },
    });
    const result = walkThrough([oneOf({ name: "front", members: [nlb, nginx] })], {
      connection: {
        kind: ConnectionKind.PROXY_PROTOCOL,
        address: "10.30.0.5",
        source: "203.0.113.50",
      },
      headers: { "x-forwarded-for": "198.51.100.77" },
    });
    expect(result.caller).toBeUndefined();
    expect(result.codes).toEqual(["PROXY_HEADER_UNREAD"]);
    expect(result.fullyTrusted).toBe(false);
    const read = walkThrough([oneOf({ name: "front", members: [nlb, nginx] })], {
      connection: {
        kind: ConnectionKind.PROXY_PROTOCOL,
        address: "10.20.0.5",
        source: "203.0.113.50",
      },
    });
    expect(read.caller).toMatchObject({ ip: "203.0.113.50", via: "nlb" });
  });

  it("leaves a oneOf behind the PROXY protocol proxy alone: the first proxy read the header", () => {
    const nlb = proxy({
      name: "nlb",
      trust: ["10.20.0.0/16"],
      reads: { proxyProtocol: true },
    });
    const cdnA = proxy({
      name: "cdn-a",
      trust: ["198.51.100.0/24"],
      reads: { forwardedFor: 1 },
    });
    const cdnB = proxy({
      name: "cdn-b",
      trust: ["192.0.2.0/24"],
      reads: { forwardedFor: 1 },
    });
    const result = walkThrough([nlb, oneOf({ name: "cdn", members: [cdnA, cdnB] })], {
      connection: {
        kind: ConnectionKind.PROXY_PROTOCOL,
        address: "10.20.0.5",
        source: "198.51.100.9",
      },
      headers: { "x-forwarded-for": "203.0.113.77" },
    });
    expect(result.caller).toMatchObject({ ip: "203.0.113.77", via: "cdn-a" });
    expect(result.codes).toEqual([]);
    expect(result.fullyTrusted).toBe(true);
  });
});

describe("a health check behind a front proxy that appends nothing", () => {
  it("does not apply to the load balancer as the second proxy: its health check is a missing report", () => {
    const nginx = proxy({
      name: "nginx",
      trust: ["10.0.0.0/8"],
      reads: { header: "x-real-ip", appendsForwardedFor: false },
    });
    const result = walkThrough([nginx, loadBalancer({ trust: ["10.10.0.0/16"] })], {
      connection: tcp("10.0.0.2"),
      headers: { "x-real-ip": "10.10.3.21", "user-agent": "Health-Check/1" },
    });
    expect(result.stoppedAt).toEqual({ proxy: "load-balancer", reason: "REPORT_MISSING" });
    expect(result.codes).toEqual(["REPORT_MISSING"]);
  });
});

describe("a header source that throws inside a required function", () => {
  it("makes the request INTERNAL_ERROR, not a required stop", () => {
    const result = walkThrough(
      [
        loadBalancer({ trust: ipRanges(["10.10.0.0/16"]) }),
        acme({
          trust: acmeRanges,
          required: (input) => input.headers.get("host") !== "direct.example.com",
        }),
      ],
      {
        connection: tcp("10.10.3.21"),
        headers: {
          get: (name: string) => {
            if (name === "host") throw new Error("broken");
            return name === "x-forwarded-for" ? "198.51.100.9" : null;
          },
        },
      },
    );
    expect(result.stoppedAt?.reason).toBe("INTERNAL_ERROR");
    expect(result.codes).toEqual(["INTERNAL_ERROR"]);
  });
});
