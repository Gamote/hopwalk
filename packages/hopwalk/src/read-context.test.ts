import { describe, expect, it } from "vitest";
import { tcp, walkThrough } from "../test/walk-helpers.js";
import {
  AnomalyClass,
  ConnectionKind,
  defineProxy,
  ipRanges,
  proxy,
  type Trusted,
} from "./index.js";

const gatewayRanges = ipRanges(["10.20.0.0/16"]);
type Spec = Parameters<typeof defineProxy>[0];
const base = {
  name: "gateway",
  reads: { headers: ["x-gateway-client"] },
  trust: (at: { inRanges(set: typeof gatewayRanges): Trusted | undefined }) =>
    at.inRanges(gatewayRanges),
  read: (at: { header(name: "x-gateway-client"): never }) => at.header("x-gateway-client"),
};

describe("the read context", () => {
  function reading(
    read: unknown,
    reads: Record<string, unknown> = { headers: ["x-gateway-client"] },
    extra: Record<string, unknown> = {},
  ) {
    return defineProxy({ ...base, reads, read, ...extra } as unknown as Spec);
  }
  const withHeaders = (headers: Record<string, string>) => ({
    connection: tcp("10.20.0.5"),
    headers,
  });

  it.each([
    [
      "a throw",
      () => {
        throw new Error("broken");
      },
    ],
    ["a promise", async () => undefined],
    ["a value that is not a report", () => "203.0.113.7"],
  ])("stops the walk on %s, with TRUST_CHECK_ERROR and REPORT_INVALID", (_, read) => {
    const result = walkThrough([reading(read)], withHeaders({ "x-gateway-client": "203.0.113.7" }));
    expect(result.caller).toBeUndefined();
    expect(result.stoppedAt).toEqual({ proxy: "gateway", reason: "REPORT_INVALID" });
    expect(result.codes).toEqual(["TRUST_CHECK_ERROR", "REPORT_INVALID"]);
    expect(result.anomalies[0]?.concern).toEqual({ proxy: "gateway" });
  });

  it.each([
    [
      "an undeclared header",
      (at: Record<"header", (...args: unknown[]) => unknown>) => at.header("x-other"),
    ],
    [
      "X-Forwarded-For past the declaration",
      (at: Record<"forwardedFor", (...args: unknown[]) => unknown>) => at.forwardedFor(2),
    ],
    [
      "Forwarded past the declaration",
      (at: Record<"forwarded", (...args: unknown[]) => unknown>) => at.forwarded(2),
    ],
    [
      "the PROXY source without proxyProtocol",
      (at: Record<"proxySource", (...args: unknown[]) => unknown>) => at.proxySource(),
    ],
    [
      "an undeclared value",
      (at: Record<"value" | "forwardedFor", (...args: unknown[]) => unknown>) => {
        at.value("user-agent");
        return at.forwardedFor(1);
      },
    ],
    [
      "notFullyTrusted with a code that is not integrity",
      (at: Record<"notFullyTrusted" | "forwardedFor", (...args: unknown[]) => unknown>) => {
        at.notFullyTrusted("gw-note");
        return at.forwardedFor(1);
      },
    ],
    [
      "an undeclared stop reason",
      (at: Record<"stop", (...args: unknown[]) => unknown>) => at.stop("elsewhere"),
    ],
    [
      "a header declared only for its text, read as the report",
      (at: Record<"header", (...args: unknown[]) => unknown>) => at.header("x-gateway-note"),
    ],
    [
      "a header declared only for its text, parsed",
      (at: Record<"parsed" | "forwardedFor", (...args: unknown[]) => unknown>) => {
        at.parsed("x-gateway-note");
        return at.forwardedFor(1);
      },
    ],
    [
      "X-Forwarded-For with no entries",
      (at: Record<"forwardedFor", (...args: unknown[]) => unknown>) => at.forwardedFor(0),
    ],
    [
      "X-Forwarded-For with a count that is not a whole number",
      (at: Record<"forwardedFor", (...args: unknown[]) => unknown>) => at.forwardedFor(Number.NaN),
    ],
    [
      "a header name that is not text, even when the read catches the throw",
      (at: Record<"value" | "forwardedFor", (...args: unknown[]) => unknown>) => {
        try {
          at.value(42);
        } catch {}
        return at.forwardedFor(1);
      },
    ],
    [
      "infrastructure of a value this read did not make, even when the read catches the throw",
      (at: Record<"infrastructure" | "forwardedFor", (...args: unknown[]) => unknown>) => {
        try {
          at.infrastructure({ address: "198.51.100.7" });
        } catch {}
        return at.forwardedFor(1);
      },
    ],
  ])("refuses %s", (_, read) => {
    const result = walkThrough(
      [
        reading(
          read,
          { forwardedFor: 1, values: ["x-gateway-note"] },
          { anomalies: { "gw-note": AnomalyClass.SUSPICIOUS } },
        ),
      ],
      { connection: tcp("10.20.0.5"), headers: { "x-forwarded-for": "203.0.113.7, 198.51.100.7" } },
    );
    expect(result.stoppedAt).toEqual({ proxy: "gateway", reason: "REPORT_INVALID" });
    expect(result.codes).toContain("TRUST_CHECK_ERROR");
  });

  it("moves the cursor with parsedForwardedFor and reads the next entries", () => {
    const twoReads = reading(
      (at: { parsedForwardedFor(n: number): unknown; forwardedFor(n: number): unknown }) => {
        at.parsedForwardedFor(1);
        return at.forwardedFor(1);
      },
      { forwardedFor: 2 },
    );
    const result = walkThrough(
      [twoReads],
      withHeaders({ "x-forwarded-for": "203.0.113.7, 198.51.100.7" }),
    );
    expect(result.caller?.ip).toBe("203.0.113.7");
  });

  it("stops with a declared reason and no client, raising REPORT_INVALID", () => {
    const stopping = reading(
      (at: { stop(reason: string): unknown }) => at.stop("other-profile"),
      { headers: ["x-gateway-client"] },
      { reasons: ["other-profile"] },
    );
    const result = walkThrough([stopping], withHeaders({}));
    expect(result.stoppedAt).toEqual({ proxy: "gateway", reason: "other-profile" });
    expect(result.codes).toEqual(["REPORT_INVALID"]);
  });

  it.each(["REPORT_MISSING", "REPORT_INVALID"])("stops with %s without declaring it", (reason) => {
    const stopping = reading((at: { stop(reason: string): unknown }) => at.stop(reason));
    const result = walkThrough([stopping], withHeaders({}));
    expect(result.stoppedAt).toEqual({ proxy: "gateway", reason });
    expect(result.codes).toEqual([reason]);
  });

  it("stops on a repeated header read as the report, raising DUPLICATE_HEADER", () => {
    const result = walkThrough(
      [reading(base.read)],
      withHeaders({ "x-gateway-client": "203.0.113.7, 198.51.100.1" }),
    );
    expect(result.stoppedAt).toEqual({ proxy: "gateway", reason: "REPORT_INVALID" });
    expect(result.codes).toEqual(["DUPLICATE_HEADER", "REPORT_INVALID"]);
  });

  it("tags an infrastructure report, leaves a stop a stop, and raises a registered integrity code that makes the result not fully trusted", () => {
    const tagging = reading(
      (at: {
        header(name: string): unknown;
        infrastructure(report: unknown): unknown;
        notFullyTrusted(code: string): void;
      }) => {
        at.notFullyTrusted("gw-foreign");
        return at.infrastructure(at.header("x-gateway-client"));
      },
      { headers: ["x-gateway-client"] },
      { anomalies: { "gw-foreign": AnomalyClass.INTEGRITY } },
    );
    const result = walkThrough([tagging], withHeaders({ "x-gateway-client": "203.0.113.7" }));
    expect(result.caller).toMatchObject({ ip: "203.0.113.7", infrastructure: true });
    expect(result.codes).toEqual(["gw-foreign"]);
    expect(result.anomalies[0]?.concern).toEqual({ proxy: "gateway" });
    expect(result.fullyTrusted).toBe(false);
    expect(walkThrough([tagging], withHeaders({})).stoppedAt).toEqual({
      proxy: "gateway",
      reason: "REPORT_MISSING",
    });
  });

  it("shows a refused address on the report and still stops", () => {
    let shown: unknown;
    const showing = reading(
      (at: { header(name: string): { address: unknown } }) => {
        const report = at.header("x-gateway-client");
        shown = report.address;
        return report;
      },
      { headers: ["x-gateway-client"] },
      { edge: true },
    );
    const result = walkThrough([showing], withHeaders({ "x-gateway-client": "10.1.2.3" }));
    expect(shown).toBe("10.1.2.3");
    expect(result.stoppedAt?.reason).toBe("REPORT_INVALID");
  });

  it("gives nothing from parsed on a repeated header, raising DUPLICATE_HEADER, and the read continues", () => {
    const parsing = reading(
      (at: { parsed(name: string): unknown; header(name: string): unknown }) => {
        at.parsed("x-alt");
        return at.header("x-gateway-client");
      },
      { headers: ["x-gateway-client", "x-alt"] },
    );
    const result = walkThrough(
      [parsing],
      withHeaders({ "x-gateway-client": "203.0.113.7", "x-alt": "198.51.100.1, 198.51.100.2" }),
    );
    expect(result.caller?.ip).toBe("203.0.113.7");
    expect(result.codes).toEqual(["DUPLICATE_HEADER"]);
  });

  describe("an address that the app's own code found", () => {
    type Reads = Record<"value" | "report" | "infrastructure", (...args: unknown[]) => unknown>;
    const found = (text: string | undefined, extra: Record<string, unknown> = {}) => {
      const { options, ...spec } = extra;
      const json = reading(
        (at: Reads) => {
          const context = JSON.parse(String(at.value("x-context") ?? "{}"));
          return at.report(context.http?.sourceIp, options);
        },
        { headers: ["x-context"] },
        spec,
      );
      return walkThrough([json], withHeaders(text === undefined ? {} : { "x-context": text }));
    };
    const holding = (sourceIp: unknown) => JSON.stringify({ http: { sourceIp } });

    it.each<[string, string, Record<string, unknown>, string]>([
      ["one address", "203.0.113.7", {}, "203.0.113.7"],
      ["IPv6, however it is written", "2001:DB8:0:0::1", {}, "2001:db8::1"],
      ["with a port", "203.0.113.7:4711", { options: { allowPort: true } }, "203.0.113.7"],
      ["a private one", "10.1.2.3", {}, "10.1.2.3"],
    ])("is the caller's: %s", (_, address, extra, ip) => {
      const { caller, codes } = found(holding(address), extra);
      expect(caller).toMatchObject({ ip, via: "gateway", infrastructure: false });
      expect(codes).toEqual([]);
    });

    it.each<[string, string | undefined, Record<string, unknown>, readonly string[]]>([
      ["nothing", undefined, {}, ["REPORT_MISSING"]],
      ["text that is no address", holding("unknown"), {}, ["REPORT_INVALID"]],
      ["empty text", holding(""), {}, ["REPORT_INVALID"]],
      ["a list", holding("203.0.113.7, 198.51.100.7"), {}, ["REPORT_INVALID"]],
      ["a port nobody allowed", holding("203.0.113.7:4711"), {}, ["REPORT_INVALID"]],
      ["multicast", holding("224.0.0.1"), {}, ["REPORT_INVALID"]],
      ["a private one from an edge", holding("10.1.2.3"), { edge: true }, ["REPORT_INVALID"]],
      ["a number", holding(4711), {}, ["TRUST_CHECK_ERROR", "REPORT_INVALID"]],
      ["broken JSON", "{", {}, ["TRUST_CHECK_ERROR", "REPORT_INVALID"]],
    ])("gives nobody for %s", (_, text, extra, codes) => {
      const result = found(text, extra);
      expect(result.caller).toBeUndefined();
      expect(result.stoppedAt).toEqual({ proxy: "gateway", reason: codes.at(-1) });
      expect(result.codes).toEqual(codes);
    });

    it("can be marked as a machine's", () => {
      const machine = reading((at: Reads) => at.infrastructure(at.report("203.0.113.7")));
      expect(walkThrough([machine], withHeaders({})).caller?.infrastructure).toBe(true);
    });

    it.each<[string, (at: Reads) => unknown]>([
      ["", (at) => at.report("10.20.0.9")],
      [
        ", even when the read catches the throw",
        (at) => {
          try {
            return at.report("10.20.0.9");
          } catch {
            return (at as unknown as { forwardedFor(n: number): unknown }).forwardedFor(1);
          }
        },
      ],
    ])("is refused in a proxy that repeats, which would ask for it without end%s", (_, read) => {
      const repeating = reading(
        read,
        { forwardedFor: 1 },
        { trust: ["10.20.0.0/16"], repeats: true },
      );
      const result = walkThrough([repeating], withHeaders({ "x-forwarded-for": "203.0.113.7" }));
      expect(result.caller).toBeUndefined();
      expect(result.codes).toEqual(["TRUST_CHECK_ERROR", "REPORT_INVALID"]);
    });
  });

  it("reads a PROXY source checked as a report", () => {
    const nlb = proxy({
      name: "nlb",
      trust: ["10.10.0.0/20"],
      reads: { proxyProtocol: true },
    });
    const proxied = (source: string) => ({
      connection: { kind: ConnectionKind.PROXY_PROTOCOL, address: "10.10.0.5", source },
    });
    expect(walkThrough([nlb], proxied("203.0.113.7")).caller).toMatchObject({
      ip: "203.0.113.7",
      via: "nlb",
    });
    expect(walkThrough([nlb], proxied("")).stoppedAt?.reason).toBe("REPORT_INVALID");
    expect(walkThrough([nlb], proxied("")).codes).toEqual(["REPORT_INVALID"]);
    expect(walkThrough([nlb], proxied("224.0.0.1")).stoppedAt?.reason).toBe("REPORT_INVALID");
    const plain = walkThrough([nlb], { connection: tcp("10.10.0.5") });
    expect(plain.stoppedAt).toEqual({ proxy: "nlb", reason: "REPORT_MISSING" });
    const outsider = walkThrough([nlb], {
      connection: {
        kind: ConnectionKind.PROXY_PROTOCOL,
        address: "198.51.100.9",
        source: "203.0.113.7",
      },
    });
    expect(outsider.caller).toMatchObject({ ip: "198.51.100.9", via: "connection" });
  });
});
