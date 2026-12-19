import { describe, expect, it, vi } from "vitest";
import { tcp, walkThrough } from "../test/walk-helpers.js";
import { defineProxy, ipRanges, type Trusted } from "./index.js";

const gatewayRanges = ipRanges(["10.20.0.0/16"]);
type Spec = Parameters<typeof defineProxy>[0];
const base = {
  name: "gateway",
  reads: { headers: ["x-gateway-client"] },
  trust: (at: { inRanges(set: typeof gatewayRanges): Trusted | undefined }) =>
    at.inRanges(gatewayRanges),
  read: (at: { header(name: "x-gateway-client"): never }) => at.header("x-gateway-client"),
};

describe("the view", () => {
  const view = (fn: unknown) => defineProxy({ ...base, view: fn } as unknown as Spec);

  it("runs only when the read gave a report", () => {
    const fn = vi.fn(() => ({ ran: true }));
    const result = walkThrough([view(fn)], { connection: tcp("10.20.0.5") });
    expect(result.stoppedAt?.reason).toBe("REPORT_MISSING");
    expect(fn).not.toHaveBeenCalled();
    expect(result.views["gateway"]).toBeUndefined();
  });

  it("gives no view on a throw or a promise, with TRUST_CHECK_ERROR, and the walk goes on", () => {
    const input = { connection: tcp("10.20.0.5"), headers: { "x-gateway-client": "203.0.113.7" } };
    const throwing = walkThrough(
      [
        view(() => {
          throw new Error("x");
        }),
      ],
      input,
    );
    expect(throwing.caller?.ip).toBe("203.0.113.7");
    expect(throwing.views["gateway"]).toBeUndefined();
    expect(throwing.codes).toEqual(["TRUST_CHECK_ERROR"]);
    expect(throwing.anomalies[0]?.concern).toEqual({ proxy: "gateway" });
    expect(walkThrough([view(async () => ({}))], input).codes).toEqual(["TRUST_CHECK_ERROR"]);
  });

  it("reads its report, declared values and the entries the read passed", () => {
    const viewing = defineProxy({
      name: "gateway",
      reads: { forwardedFor: 2, headers: ["x-alt"], values: ["x-port"] },
      trust: gatewayRanges,
      read: (at) => at.forwardedFor(2),
      view: (at) => ({
        report: at.report,
        port: at.value("x-port"),
        alt: at.parsed("x-alt"),
        passed: at.passedForwardedFor(),
      }),
    });
    const result = walkThrough([viewing], {
      connection: tcp("10.20.0.5"),
      headers: {
        "x-forwarded-for": "198.51.100.66, 203.0.113.7, garbage",
        "x-port": "443",
        "x-alt": "198.51.100.1",
      },
    });
    expect(result.views["gateway"]).toEqual({
      report: "203.0.113.7",
      port: "443",
      alt: "198.51.100.1",
      passed: ["203.0.113.7"],
    });
    expect(Object.isFrozen((result.views["gateway"] as { passed: unknown }).passed)).toBe(true);
  });
});

describe("a view that reads a header it did not declare", () => {
  it.each([
    ["value", (at: { value(name: string): unknown }) => at.value("x-other")],
    ["parsed", (at: { parsed(name: string): unknown }) => at.parsed("x-other")],
    [
      "parsed on a header declared only as a value",
      (at: { parsed(name: string): unknown }) => at.parsed("x-port"),
    ],
  ])("fails through %s even when it catches the exception, and the result stands", (_, read) => {
    const result = walkThrough(
      [
        defineProxy({
          ...base,
          reads: { headers: ["x-gateway-client"], values: ["x-port"] },
          view: (at: never) => {
            try {
              read(at);
            } catch {
              // A view that hides the violation still fails.
            }
            return { read: true };
          },
        } as unknown as Spec),
      ],
      { connection: tcp("10.20.0.5"), headers: { "x-gateway-client": "203.0.113.7" } },
    );
    expect(result.caller?.ip).toBe("203.0.113.7");
    expect(result.views["gateway"]).toBeUndefined();
    expect(result.codes).toEqual(["TRUST_CHECK_ERROR"]);
  });
});

describe("a view that cannot be frozen", () => {
  it("is dropped with TRUST_CHECK_ERROR, and the result stands", () => {
    const unfreezable = defineProxy({
      ...base,
      view: () =>
        new Proxy(
          {},
          {
            preventExtensions() {
              throw new Error("cannot be frozen");
            },
          },
        ),
    } as unknown as Spec);
    const result = walkThrough([unfreezable], {
      connection: tcp("10.20.0.5"),
      headers: { "x-gateway-client": "203.0.113.7" },
    });
    expect(result.caller?.ip).toBe("203.0.113.7");
    expect(result.views["gateway"]).toBeUndefined();
    expect(result.codes).toEqual(["TRUST_CHECK_ERROR"]);
  });
});
