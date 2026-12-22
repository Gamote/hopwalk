import { describe, expect, it, vi } from "vitest";
import { ConnectionKind, createAdapter, Hopwalk, ipRanges, proxy } from "./index.js";

/** A framework's request as an adapter author sees it: the peer and the headers, read by `input`. */
interface Context {
  readonly peer: string;
  readonly headers: Record<string, string>;
  readonly trustsEveryProxy?: boolean;
}

const chain = (onWarning?: (warning: { code: string }) => void) =>
  new Hopwalk({
    proxies: [proxy({ name: "lb", trust: ipRanges(["10.10.0.0/16"]), reads: { forwardedFor: 1 } })],
    onWarning,
  });
const input = (ctx: Context) => ({
  connection: { kind: ConnectionKind.TCP, address: ctx.peer } as const,
  headers: new Headers(ctx.headers),
});
const viaLoadBalancer = (): Context => ({
  peer: "10.10.3.21",
  headers: { "x-forwarded-for": "203.0.113.7" },
});

describe("createAdapter", () => {
  it("resolves a captured request on the first read and keeps the result per request", () => {
    const onWarning = vi.fn();
    const adapter = createAdapter(chain(onWarning), { name: "custom", input });
    const ctx = viaLoadBalancer();
    adapter.capture(ctx);
    const who = adapter.resolve(ctx);
    expect(who.client).toMatchObject({ ip: "203.0.113.7", via: "lb" });
    expect(adapter.resolve(ctx)).toBe(who);
    expect(adapter.resolve(viaLoadBalancer())).not.toBe(who);
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "ADAPTER_REGISTERED_LATE",
    ]);
  });

  it("asks trustsEveryProxy on the first request only, and warns once with the adapter's name", () => {
    const onWarning = vi.fn();
    const trustsEveryProxy = vi.fn((ctx: Context) => ctx.trustsEveryProxy === true);
    const adapter = createAdapter(chain(onWarning), { name: "custom", input, trustsEveryProxy });
    for (let request = 0; request < 3; request++)
      adapter.capture({ ...viaLoadBalancer(), trustsEveryProxy: true });
    expect(trustsEveryProxy).toHaveBeenCalledTimes(1);
    expect(onWarning.mock.calls.map(([warning]) => [warning.code, warning.message])).toEqual([
      ["FRAMEWORK_TRUSTS_EVERY_PROXY", expect.stringMatching(/^hopwalk \(custom adapter\): /)],
    ]);
    const lateWarning = vi.fn();
    const late = createAdapter(chain(lateWarning), { name: "custom", input, trustsEveryProxy });
    late.resolve({ ...viaLoadBalancer(), trustsEveryProxy: true });
    expect(lateWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "FRAMEWORK_TRUSTS_EVERY_PROXY",
      "ADAPTER_REGISTERED_LATE",
    ]);
  });

  it("asks countsProxies on the first request only, also when trustsEveryProxy throws", () => {
    const onWarning = vi.fn();
    const countsProxies = vi.fn(() => true);
    const adapter = createAdapter(chain(onWarning), {
      name: "custom",
      input,
      trustsEveryProxy: () => {
        throw new Error("broken");
      },
      countsProxies,
    });
    for (let request = 0; request < 3; request++) adapter.capture(viaLoadBalancer());
    expect(countsProxies).toHaveBeenCalledTimes(1);
    expect(onWarning.mock.calls).toEqual([
      [
        {
          code: "FRAMEWORK_COUNTS_PROXIES",
          message:
            "hopwalk (custom adapter): the framework trusts proxies by a number, and a number doesn't check who connects. Its own client address may be your proxy's, or one that the visitor chose. Never use it, use the adapter's resolve(). See https://github.com/Gamote/hopwalk/blob/main/docs/reference/codes.md#framework_counts_proxies",
        },
      ],
    ]);
  });

  it("gives INTERNAL_ERROR, never a throw, when input or trustsEveryProxy throws, and passes on what input threw", () => {
    const onWarning = vi.fn();
    const broken = new Error("broken");
    const adapter = createAdapter(chain(onWarning), {
      name: "custom",
      input: (): never => {
        throw broken;
      },
      trustsEveryProxy: () => {
        throw new Error("broken");
      },
    });
    const ctx = viaLoadBalancer();
    expect(() => adapter.capture(ctx)).not.toThrow();
    expect(adapter.resolve(ctx).anomalies.map((anomaly) => anomaly.code)).toEqual([
      "INTERNAL_ERROR",
    ]);
    expect(onWarning.mock.calls).toEqual([
      [
        {
          code: "UNEXPECTED_ERROR",
          message: expect.stringContaining("the input function of the custom adapter"),
          error: broken,
        },
      ],
    ]);
  });

  it("takes only a Hopwalk, a name and an input function", () => {
    expect(() => createAdapter({} as never, { name: "custom", input })).toThrow(TypeError);
    expect(() => createAdapter(chain(), { name: "custom" } as never)).toThrow(TypeError);
    expect(() => createAdapter(chain(), { input } as never)).toThrow(TypeError);
  });
});
