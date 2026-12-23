import { describe, expect, it, vi } from "vitest";
import { tcp, walkThrough } from "../test/walk-helpers.js";
import {
  type AnyProxy,
  defineProxy,
  type HopwalkInput,
  ipRanges,
  oneOf,
  proxy,
  specialRanges,
  type Trusted,
} from "./index.js";

const gatewayRanges = ipRanges(["10.20.0.0/16"]);
const at10 = { connection: tcp("10.20.0.5") };
type Spec = Parameters<typeof defineProxy>[0];
const base = {
  name: "gateway",
  reads: { headers: ["x-gateway-client"] },
  trust: (at: { inRanges(set: typeof gatewayRanges): Trusted | undefined }) =>
    at.inRanges(gatewayRanges),
  read: (at: { header(name: "x-gateway-client"): never }) => at.header("x-gateway-client"),
};

describe("a call outside the declarations fails, whatever the function returns", () => {
  function gateway(trust: Spec["trust"], extra: Record<string, unknown> = {}) {
    return defineProxy({ ...base, trust, ...extra } as unknown as Spec);
  }

  it.each([
    [
      "a throw",
      () => {
        throw new Error("broken");
      },
    ],
    ["a promise", async () => undefined],
    ["a value that is not a check", () => true],
    ["a hand-made check", () => ({})],
  ])(
    "makes %s in a check not trusted, with TRUST_CHECK_ERROR, also when the proxy isn't required",
    (_, check) => {
      for (const required of [true, false]) {
        const result = walkThrough(
          [gateway(check as unknown as Spec["trust"], { required })],
          at10,
        );
        expect(result.stoppedAt).toEqual({ proxy: "gateway", reason: "NOT_TRUSTED" });
        expect(result.codes).toEqual(["TRUST_CHECK_ERROR", "REQUIRED_PROXY_NOT_TRUSTED"]);
        expect(result.anomalies[0]?.concern).toEqual({ proxy: "gateway" });
        expect(result.fullyTrusted).toBe(false);
      }
    },
  );

  it("catches and ignores a check's rejected promise", async () => {
    const result = walkThrough(
      [gateway((async () => Promise.reject(new Error("late"))) as unknown as Spec["trust"])],
      at10,
    );
    expect(result.codes).toContain("TRUST_CHECK_ERROR");
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("fails a check that caught the throw of a call outside its declarations", () => {
    const check = gateway(((at: {
      anomaly(code: string): void;
      inRanges(set: unknown): unknown;
    }) => {
      try {
        at.anomaly("not-registered");
      } catch {
        // The violation is recorded whatever the function does with the throw.
      }
      return at.inRanges(gatewayRanges);
    }) as unknown as Spec["trust"]);
    expect(walkThrough([check], at10).codes).toEqual([
      "TRUST_CHECK_ERROR",
      "REQUIRED_PROXY_NOT_TRUSTED",
    ]);
  });

  it("counts a Trusted value only in the call whose context made it", () => {
    let kept: unknown;
    const remembering = gateway(((at: { inRanges(set: unknown): unknown }) => {
      kept ??= at.inRanges(gatewayRanges);
      return kept;
    }) as unknown as Spec["trust"]);
    const first = walkThrough([remembering], {
      ...at10,
      headers: { "x-gateway-client": "203.0.113.7" },
    });
    expect(first.caller?.ip).toBe("203.0.113.7");
    const second = walkThrough([remembering], {
      connection: tcp("198.51.100.9"),
      headers: { "x-gateway-client": "203.0.113.7" },
    });
    expect(second.stoppedAt).toEqual({ proxy: "gateway", reason: "NOT_TRUSTED" });
    expect(second.codes).toContain("TRUST_CHECK_ERROR");
  });

  it.each([
    [
      "exclusiveConnection on a proxy that is not first",
      (at: Record<"exclusiveConnection", (...args: unknown[]) => unknown>) =>
        at.exclusiveConnection(),
      true,
    ],
    [
      "inRanges with a range list",
      (at: Record<"inRanges", (...args: unknown[]) => unknown>) => at.inRanges(["10.0.0.0/8"]),
      false,
    ],
    [
      "inRanges with a set too wide to trust",
      (at: Record<"inRanges", (...args: unknown[]) => unknown>) =>
        at.inRanges(specialRanges.classE),
      false,
    ],
    [
      "an undeclared credential",
      (at: Record<"credential", (...args: unknown[]) => unknown>) =>
        at.credential("other", () => true),
      false,
    ],
    [
      "an undeclared reason",
      (at: Record<"reject", (...args: unknown[]) => unknown>) => at.reject("elsewhere"),
      false,
    ],
    [
      "an empty treatAsStrong reason",
      (at: Record<"treatAsStrong" | "inRanges", (...args: unknown[]) => unknown>) =>
        at.treatAsStrong("", at.inRanges(gatewayRanges)),
      false,
    ],
    [
      "treatAsStrong of a hand-made check",
      (at: Record<"treatAsStrong", (...args: unknown[]) => unknown>) =>
        at.treatAsStrong("only the gateway reaches the app", {}),
      false,
    ],
  ])("refuses %s", (_, check, second) => {
    const proxyUnderTest = gateway(check as unknown as Spec["trust"], { credentials: ["token"] });
    const front = proxy({ name: "front", trust: ["10.0.0.0/8"], reads: { forwardedFor: 1 } });
    const result = second
      ? walkThrough([front, proxyUnderTest], {
          connection: tcp("10.0.0.1"),
          headers: { "x-forwarded-for": "10.20.0.5" },
        })
      : walkThrough([proxyUnderTest], at10);
    expect(result.stoppedAt).toEqual({ proxy: "gateway", reason: "NOT_TRUSTED" });
    expect(result.codes).toContain("TRUST_CHECK_ERROR");
  });

  it("refuses a credential called twice in one request", () => {
    const fn = vi.fn(() => true);
    const twice = gateway(
      ((at: {
        all(...checks: unknown[]): unknown;
        credential(name: string, fn: () => boolean): unknown;
      }) =>
        at.all(at.credential("token", fn), at.credential("token", fn))) as unknown as Spec["trust"],
      { credentials: ["token"] },
    );
    const result = walkThrough([twice], at10);
    expect(result.codes).toContain("TRUST_CHECK_ERROR");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("passes a credential only on exactly true, and a throw or a promise is TRUST_CHECK_ERROR", () => {
    const run = (fn: () => unknown) =>
      walkThrough(
        [
          gateway(
            ((at: { credential(name: string, fn: () => unknown): unknown }) =>
              at.credential("token", fn)) as unknown as Spec["trust"],
            { credentials: ["token"] },
          ),
        ],
        at10,
      );
    expect(run(() => true).records["gateway"]?.assurance).toBe("STRONG");
    expect(run(() => "true").stoppedAt?.reason).toBe("NOT_TRUSTED");
    expect(run(() => 1).stoppedAt?.reason).toBe("NOT_TRUSTED");
    expect(run(() => "true").codes).toEqual(["REQUIRED_PROXY_NOT_TRUSTED"]);
    expect(run(() => null).codes).toEqual(["REQUIRED_PROXY_NOT_TRUSTED"]);
    expect(
      run(() => {
        throw new Error("x");
      }).codes,
    ).toEqual(["TRUST_CHECK_ERROR", "REQUIRED_PROXY_NOT_TRUSTED"]);
    expect(run(async () => true).codes).toEqual([
      "TRUST_CHECK_ERROR",
      "REQUIRED_PROXY_NOT_TRUSTED",
    ]);
  });

  it("trusts nothing from all() with no parts", () => {
    const empty = gateway(((at: { all(): unknown }) => at.all()) as unknown as Spec["trust"]);
    expect(walkThrough([empty], at10).stoppedAt?.reason).toBe("NOT_TRUSTED");
  });

  it("stops with a declared reason from reject", () => {
    const rejecting = gateway(
      ((at: { inRanges(set: unknown): unknown; reject(reason: string): unknown }) =>
        at.inRanges(gatewayRanges) ?? at.reject("outside-gateway")) as unknown as Spec["trust"],
      { reasons: ["outside-gateway"] },
    );
    expect(walkThrough([rejecting], { connection: tcp("198.51.100.9") }).stoppedAt).toEqual({
      proxy: "gateway",
      reason: "outside-gateway",
    });
  });

  it("runs each function at most once per request", () => {
    const trust = vi.fn((at: { inRanges(set: unknown): unknown }) => at.inRanges(gatewayRanges));
    const read = vi.fn((at: { header(name: string): unknown }) => at.header("x-gateway-client"));
    const view = vi.fn(() => ({ seen: true }));
    const counted = defineProxy({ ...base, trust, read, view } as unknown as Spec);
    const result = walkThrough([counted], {
      connection: tcp("10.20.0.5"),
      headers: { "x-gateway-client": "203.0.113.7" },
    });
    expect(result.views["gateway"]).toEqual({ seen: true });
    expect([trust, read, view].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1]);
  });
});

describe("a header source that breaks its contract", () => {
  it.each<[string, (proxy: AnyProxy) => AnyProxy]>([
    ["a proxy", (proxy) => proxy],
    [
      "a member of a oneOf",
      (proxy) =>
        oneOf({
          name: "way-in",
          members: [
            proxy,
            defineProxy({ ...base, name: "other", trust: ["10.99.0.0/16"] } as unknown as Spec),
          ] as never,
        }),
    ],
  ])(
    "makes the request INTERNAL_ERROR at %s, even inside a user function that catches it",
    (_, placed) => {
      const catching = defineProxy({
        ...base,
        credentials: ["token"],
        trust: (at: { credential(name: string, fn: (input: HopwalkInput) => boolean): unknown }) =>
          at.credential("token", (input) => {
            try {
              return input.headers.get("x-token") === "s";
            } catch {
              return true;
            }
          }),
      } as unknown as Spec);
      const result = walkThrough([placed(catching)], {
        connection: tcp("10.20.0.5"),
        headers: {
          get: () => {
            throw new Error("broken source");
          },
        },
      });
      expect(result.caller).toBeUndefined();
      expect(result.stoppedAt).toEqual({ proxy: "gateway", reason: "INTERNAL_ERROR" });
      expect(result.codes).toEqual(["INTERNAL_ERROR"]);
    },
  );
});
