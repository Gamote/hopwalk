import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConnectionKind,
  createAdapter,
  Hopwalk,
  type HopwalkInput,
  type HopwalkWarning,
  ipRanges,
  proxy,
  unreadableInput,
} from "./index.js";

/** A framework's request as an adapter author sees it: the peer and the headers, read by `input`. */
interface Context {
  readonly peer: string;
  readonly headers: Record<string, string>;
  readonly trustsEveryProxy?: boolean;
}

const chain = (onWarning?: (warning: HopwalkWarning) => void) =>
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

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;
/** Frees what nothing holds any more. What the current job made stays until the job ends. */
async function collectGarbage(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  gc();
}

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

  describe("the request's headers", () => {
    afterEach(() => vi.unstubAllGlobals());
    const unread = "headers that no setting reads: x-real-ip; a visitor can send such headers too";
    const lastLine = (who: { explain(): string }) => who.explain().split("\n").at(-1);
    const withRealIp = (): Context => {
      const ctx = viaLoadBalancer();
      return { ...ctx, headers: { ...ctx.headers, "x-real-ip": "192.0.2.1" } };
    };

    it("are there for explain() as long as the request is, also when it was captured late", async () => {
      const adapter = createAdapter(chain(vi.fn()), { name: "custom", input });
      const [captured, late] = [withRealIp(), withRealIp()];
      adapter.capture(captured);
      const results = [adapter.resolve(captured), adapter.resolve(late)];
      await collectGarbage();
      expect(results.map(lastLine)).toEqual([unread, unread]);
      expect(results).toEqual([adapter.resolve(captured), adapter.resolve(late)]);
    });

    it("aren't kept in memory by a result that the app keeps", async () => {
      const adapter = createAdapter(chain(), { name: "custom", input });
      const kept = Array.from({ length: 20 }, () => {
        const ctx = withRealIp();
        adapter.capture(ctx);
        return adapter.resolve(ctx);
      });
      expect(kept.map(lastLine)).toEqual(kept.map(() => unread));
      await collectGarbage();
      expect(kept.map(({ client }) => client?.ip)).toEqual(kept.map(() => "203.0.113.7"));
      expect(kept.filter((who) => lastLine(who) === unread)).toEqual([]);
    });

    it("are held by the result of a direct resolve, since nothing else holds them", async () => {
      const kept = Array.from({ length: 20 }, () => chain().resolve(input(withRealIp())));
      await collectGarbage();
      expect(kept.map(lastLine)).toEqual(kept.map(() => unread));
    });

    it("cost no address on a platform without WeakRef", () => {
      vi.stubGlobal("WeakRef", undefined);
      const adapter = createAdapter(chain(), { name: "custom", input });
      const ctx = withRealIp();
      adapter.capture(ctx);
      expect(adapter.resolve(ctx).client?.ip).toBe("203.0.113.7");
      expect(lastLine(adapter.resolve(ctx))).toBe(
        "read x-forwarded-for: address, 11 characters, 203.0.113.7",
      );
    });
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

  it("asks each question again until a request can answer it", () => {
    const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
    const answers = (...given: readonly (boolean | undefined | Error)[]) => {
      const left = [...given];
      return vi.fn(() => {
        const answer = left.shift();
        if (answer instanceof Error) throw answer;
        return answer;
      });
    };
    const trustsEveryProxy = answers(undefined, new Error("no app"), false);
    const countsProxies = answers(undefined, undefined, undefined, true);
    const adapter = createAdapter(chain(onWarning), {
      name: "custom",
      input,
      trustsEveryProxy,
      countsProxies,
    });
    for (let request = 0; request < 6; request++) adapter.capture(viaLoadBalancer());
    expect(trustsEveryProxy).toHaveBeenCalledTimes(3);
    expect(countsProxies).toHaveBeenCalledTimes(4);
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "FRAMEWORK_COUNTS_PROXIES",
    ]);
  });

  it("says what to do for a WebSocket when a request comes late", () => {
    const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
    createAdapter(chain(onWarning), { name: "custom", input }).resolve(viaLoadBalancer());
    expect(onWarning.mock.calls).toEqual([
      [
        {
          code: "ADAPTER_REGISTERED_LATE",
          message:
            "hopwalk (custom adapter): a request reached resolve() before the adapter captured it; register the adapter before the routes, on the app that serves them. A request that opens a WebSocket may never reach the adapter. Its result is right if you ask as soon as it opens, and then you can ignore this. See https://github.com/Gamote/hopwalk/blob/main/docs/reference/codes.md#adapter_registered_late",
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

  describe("given something that isn't a request", () => {
    const secret = "203.0.113.99";
    const read = (ctx: Context): HopwalkInput =>
      ctx.peer === undefined ? unreadableInput() : input(ctx);
    const adapterWith = (
      onWarning: (warning: HopwalkWarning) => void,
      readInput: (ctx: Context) => HopwalkInput,
    ) => createAdapter(chain(onWarning), { name: "custom", input: readInput });
    const warned = (use: (adapter: ReturnType<typeof adapterWith>) => void, readInput = read) => {
      const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
      use(adapterWith(onWarning, readInput));
      return onWarning.mock.calls.map(([warning]) => warning);
    };
    const UNREADABLE = {
      code: "INPUT_UNREADABLE",
      message:
        "hopwalk (custom adapter): got something that isn't a request, or one that can't be read, so there is no visitor. Give resolve() the object that the framework passes to your routes, its request or its context, and not a part of it. Where there is only Node's own request, as when a WebSocket opens, call hopwalk.resolve(nodeInput(request)) instead. If the request is the right one, the adapter needs an input function that can read it. See https://github.com/Gamote/hopwalk/blob/main/docs/reference/codes.md#input_unreadable",
    };

    it.each<[string, unknown]>([
      ["nothing", undefined],
      ["null", null],
      ["a text", secret],
      ["a function", () => secret],
      ["another framework's request, or a part of its own", { raw: secret }],
    ])("says so once, and not that the adapter is late: %s", (_, given) => {
      expect(
        warned((adapter) => {
          for (let time = 0; time < 2; time++) {
            const who = adapter.resolve(given as never);
            expect(who.client).toBeUndefined();
            expect(who.stoppedAt?.reason).toBe("INTERNAL_ERROR");
          }
        }),
      ).toEqual([UNREADABLE]);
    });

    it("says so for a list of addresses too", () => {
      const warnings = warned((adapter) => {
        expect(adapter.allowAllExcept(["198.51.100.0/24"])(undefined as never)?.reason).toBe(
          "NO_VISITOR",
        );
      });
      expect(warnings).toEqual([UNREADABLE]);
    });

    it("says so for a captured request that the input function can't read", () => {
      const ctx = { raw: secret } as never;
      const warnings = warned((adapter) => {
        adapter.capture(ctx);
        adapter.resolve(ctx);
      });
      expect(warnings).toEqual([UNREADABLE]);
    });

    it.each<[string, unknown]>([
      ["nothing", undefined],
      ["an unknown kind", { kind: "tcp", address: secret }],
      ["a platform without a name", { kind: ConnectionKind.PLATFORM }],
    ])("says so once when the input function answers with %s", (_, connection) => {
      const unread = () =>
        (connection && { connection, headers: new Headers() }) as unknown as HopwalkInput;
      for (const isCaptured of [true, false])
        expect(
          warned((adapter) => {
            for (const ctx of [viaLoadBalancer(), viaLoadBalancer()]) {
              if (isCaptured) adapter.capture(ctx);
              expect(adapter.resolve(ctx).stoppedAt?.reason).toBe("INTERNAL_ERROR");
            }
          }, unread),
        ).toEqual([UNREADABLE]);
    });

    it.each([
      ["captured", true, []],
      ["late", false, ["ADAPTER_REGISTERED_LATE"]],
    ])("doesn't say so for an address that can't be read: %s", (_, isCaptured, codes) => {
      const inside = () => ({
        connection: { kind: ConnectionKind.TCP, address: "10.10.3.21:80" } as const,
        headers: new Headers(),
      });
      const warnings = warned((adapter) => {
        const ctx = viaLoadBalancer();
        if (isCaptured) adapter.capture(ctx);
        expect(adapter.resolve(ctx).stoppedAt?.reason).toBe("INTERNAL_ERROR");
      }, inside);
      expect(warnings.map(({ code }) => code)).toEqual(codes);
    });

    it("says so beside the same mistake with hopwalk's own resolve", () => {
      const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
      const hopwalk = chain(onWarning);
      createAdapter(hopwalk, { name: "custom", input: read }).resolve(undefined as never);
      hopwalk.resolve(undefined as never);
      expect(onWarning.mock.calls.map(([{ message }]) => message)).toEqual([
        UNREADABLE.message,
        expect.stringMatching(/^hopwalk: resolve\(\) was given something/),
      ]);
    });

    it("still says that the adapter is late for a visitor who left, and for an input that throws", () => {
      const left = { ...viaLoadBalancer(), peer: undefined } as never;
      const gone = () => ({ connection: { kind: ConnectionKind.TCP }, headers: new Headers() });
      const codes = (warnings: readonly HopwalkWarning[]) => warnings.map(({ code }) => code);
      expect(codes(warned((adapter) => void adapter.resolve(left), gone))).toEqual([
        "ADAPTER_REGISTERED_LATE",
      ]);
      const broken = (): never => {
        throw new Error("broken");
      };
      expect(codes(warned((adapter) => void adapter.resolve(left), broken))).toEqual([
        "UNEXPECTED_ERROR",
        "ADAPTER_REGISTERED_LATE",
      ]);
    });
  });

  it("takes only a Hopwalk, a name and an input function", () => {
    expect(() => createAdapter({} as never, { name: "custom", input })).toThrow(TypeError);
    expect(() => createAdapter(chain(), { name: "custom" } as never)).toThrow(TypeError);
    expect(() => createAdapter(chain(), { input } as never)).toThrow(TypeError);
  });
});
