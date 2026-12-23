import { describe, expect, it } from "vitest";
import { configErrorCode } from "../test/config-error-code.js";
import { acme, acmeRanges, loadBalancer } from "../test/example-proxies.js";
import { headersOf } from "../test/walk-helpers.js";
import {
  AnomalyClass,
  type AnyProxy,
  Assurance,
  ConfigErrorCode,
  ConnectionKind,
  credential,
  defineProxy,
  exclusiveConnection,
  Hopwalk,
  ipRanges,
  oneOf,
  proxy,
  specialRanges,
  WhenNotFirst,
} from "./index.js";

const LB = ipRanges(["10.10.0.0/16"], {
  exclusive: "the task security group admits only the load balancer",
});
const alb = () => loadBalancer({ trust: LB });
const tcp = (address: string) => ({ kind: ConnectionKind.TCP, address }) as const;

describe("the settings are checked at construction", () => {
  const nginx = (extra: Record<string, unknown> = {}) =>
    proxy({
      name: "nginx",
      trust: ipRanges(specialRanges.loopback),
      reads: { header: "x-real-ip" },
      ...extra,
    } as never);

  it.each([
    [
      "two proxies with one name",
      () =>
        new Hopwalk({
          proxies: [acme({ trust: acmeRanges }), acme({ trust: acmeRanges })] as never,
        }),
    ],
    [
      "a oneOf member named like another proxy",
      () =>
        new Hopwalk({
          proxies: [
            acme({ trust: acmeRanges }),
            oneOf({
              name: "cdn",
              members: [
                acme({ trust: acmeRanges, name: "fastly" }),
                proxy({
                  name: "acme",
                  trust: ["10.0.0.0/8"],
                  reads: { forwardedFor: 1 },
                }),
              ],
            }),
          ],
        } as never),
    ],
    [
      "a proxy further out in a oneOf's list named like another proxy",
      () =>
        new Hopwalk({
          proxies: [
            alb(),
            oneOf({
              name: "way-in",
              members: [
                [
                  proxy({ name: "a", trust: ["10.1.0.0/16"], reads: { forwardedFor: 1 } }),
                  acme({ trust: acmeRanges }),
                ],
                proxy({ name: "b", trust: ["10.2.0.0/16"], reads: { forwardedFor: 1 } }),
              ],
            }),
            acme({ trust: acmeRanges }),
          ],
        } as never),
    ],
    [
      "two unnamed proxies",
      () =>
        new Hopwalk({
          proxies: [
            proxy({ trust: ["10.0.0.0/8"], reads: { forwardedFor: 1 } }),
            proxy({ trust: ["10.1.0.0/16"], reads: { forwardedFor: 1 } }),
          ],
        } as never),
    ],
    [
      "a proxy named like another proxy's credential check",
      () =>
        new Hopwalk({
          proxies: [
            proxy({
              name: "edge",
              trust: [ipRanges(["198.51.100.0/24"]), credential("signature", () => true)],
              reads: { forwardedFor: 1 },
            }),
            proxy({ name: "edge.signature", trust: ["10.0.0.0/8"], reads: { forwardedFor: 1 } }),
          ],
        } as never),
    ],
  ])("refuses %s: DUPLICATE_NAME", (_, make) => {
    expect(configErrorCode(make)).toBe(ConfigErrorCode.DUPLICATE_NAME);
  });

  it("scopes credential names by proxy, so one factory used twice does not collide", () => {
    const signedProxy = (name: string) =>
      proxy({
        name,
        trust: [
          specialRanges.documentation,
          credential("origin-pull", (input) => input.headers.get("x-cert") === "ok"),
        ],
        reads: { forwardedFor: 1 },
      });
    const twice = new Hopwalk({ proxies: [signedProxy("cdn-a"), signedProxy("cdn-b")] });
    expect(twice.describeSettings()).toContain("credential cdn-a.origin-pull");
    expect(twice.describeSettings()).toContain("credential cdn-b.origin-pull");
  });

  it.each([
    [
      "an exclusive connection on a proxy that is not first",
      () => [
        alb(),
        proxy({
          name: "nginx",
          trust: exclusiveConnection("only nginx has access to the socket"),
          reads: { forwardedFor: 1 },
        }),
      ],
    ],
    [
      "proxyProtocol on a proxy that is not first",
      () => [alb(), proxy({ name: "nlb", trust: ["10.0.0.0/8"], reads: { proxyProtocol: true } })],
    ],
    [
      "healthCheck on a proxy that is not first",
      () => [
        alb(),
        proxy({
          name: "inner",
          trust: ["10.0.0.0/8"],
          reads: { forwardedFor: 1 },
          healthCheck: { userAgent: "Probe/1" },
        }),
      ],
    ],
    [
      "healthCheck with the default, whenNotFirst: REFUSE, written out",
      () => [
        alb(),
        defineProxy({
          name: "inner",
          trust: ["10.0.0.0/8"],
          reads: { forwardedFor: 1 },
          healthCheck: { userAgent: "Probe/1", whenNotFirst: WhenNotFirst.REFUSE },
          read: (at) => at.forwardedFor(1),
        }),
      ],
    ],
  ])("refuses %s: FIRST_PROXY_ONLY", (_, proxies) => {
    expect(configErrorCode(() => new Hopwalk({ proxies: proxies() as never }))).toBe(
      ConfigErrorCode.FIRST_PROXY_ONLY,
    );
  });

  it("accepts a proxy trusted by a function at a position that is not first", () => {
    const cdn = defineProxy({
      name: "cdn",
      reads: { forwardedFor: 1 },
      trust: (at) => at.inRanges(ipRanges(["198.51.100.0/24"])),
      read: (at) => at.forwardedFor(1),
    });
    expect(configErrorCode(() => new Hopwalk({ proxies: [alb(), cdn] }))).toBeUndefined();
  });

  it("keeps a preset's built-in health check inactive when it is not first", () => {
    const front = proxy({ name: "front", trust: ["10.0.0.0/8"], reads: { forwardedFor: 1 } });
    expect(configErrorCode(() => new Hopwalk({ proxies: [front, alb()] }))).toBeUndefined();
  });

  it("refuses a positional read beyond an edge, naming the likely cause", () => {
    const office = proxy({
      name: "office",
      trust: ipRanges(["10.8.0.0/16"]),
      reads: { header: "x-office-client", appendsForwardedFor: false },
      edge: { allowPrivate: true },
    });
    expect(() => new Hopwalk({ proxies: [office, alb()] })).toThrow(
      expect.objectContaining({
        code: ConfigErrorCode.POSITIONAL_READ_BEYOND,
        message: expect.stringContaining("was the list written outermost first?"),
      }),
    );
    expect(
      configErrorCode(() => new Hopwalk({ proxies: [acme({ trust: acmeRanges }), alb()] })),
    ).toBe(ConfigErrorCode.POSITIONAL_READ_BEYOND);
  });

  it("counts a oneOf as the edge, or as reading by position, when one of its members does", () => {
    const office = proxy({
      name: "office",
      trust: ipRanges(["10.8.0.0/16"]),
      reads: { header: "x-office-client", appendsForwardedFor: false },
      edge: { allowPrivate: true },
    });
    const vpn = proxy({
      name: "vpn",
      trust: ipRanges(["10.9.0.0/16"]),
      reads: { header: "x-vpn-client", appendsForwardedFor: false },
    });
    expect(
      configErrorCode(
        () => new Hopwalk({ proxies: [oneOf({ name: "entry", members: [office, vpn] }), alb()] }),
      ),
    ).toBe(ConfigErrorCode.POSITIONAL_READ_BEYOND);
    const fastly = proxy({ name: "fastly", trust: ["151.101.0.0/16"], reads: { forwardedFor: 1 } });
    const other = proxy({
      name: "other-cdn",
      trust: ["198.51.100.0/24"],
      reads: { header: "true-client-ip" },
    });
    expect(
      configErrorCode(
        () =>
          new Hopwalk({
            proxies: [office, oneOf({ name: "cdn", members: [other, fastly] })],
          }),
      ),
    ).toBe(ConfigErrorCode.POSITIONAL_READ_BEYOND);
  });

  describe("each way through a oneOf by itself", () => {
    const at = (name: string, second: number, reads: object, extra: object = {}) =>
      proxy({ name, trust: [`10.${second}.0.0/16`], reads, ...extra } as never);
    const positional = at("positional", 1, { forwardedFor: 1 });
    const edge = at("edge", 2, { forwardedFor: 1 }, { edge: true });
    const single = at("single", 3, { header: "x-single" });
    const last = at("last", 4, { header: "x-last" });
    const socket = proxy({
      name: "socket",
      trust: exclusiveConnection("only nginx has access to the socket"),
      reads: { forwardedFor: 1 },
    });
    const wayIn = (...members: readonly unknown[]) =>
      oneOf({ name: "way-in", members: members as never }) as AnyProxy;

    it.each<[string, readonly AnyProxy[], string]>([
      ["a list, outermost first", [wayIn([edge, positional], last)], "POSITIONAL_READ_BEYOND"],
      [
        "a list with a single header before a positional read",
        [wayIn([single, positional], last)],
        "HEADER_READ_BEFORE_POSITIONAL",
      ],
      [
        "a list that ends in an edge",
        [wayIn([last, edge], single), positional],
        "POSITIONAL_READ_BEYOND",
      ],
      ["a socket further out in a list", [wayIn([last, socket], single)], "FIRST_PROXY_ONLY"],
      ["a socket behind another proxy", [last, wayIn(socket, single)], "FIRST_PROXY_ONLY"],
    ])("refuses %s", (_, proxies, code) => {
      expect(configErrorCode(() => new Hopwalk({ proxies }))).toBe(code);
    });

    it.each<[string, readonly AnyProxy[]]>([
      ["an edge and a positional read", [wayIn(edge, positional)]],
      ["a single header and a positional read", [wayIn(single, [positional, last])]],
      ["a socket and a proxy with an address", [wayIn([socket, edge], positional)]],
    ])("accepts %s that are on different ways", (_, proxies) => {
      expect(configErrorCode(() => new Hopwalk({ proxies }))).toBeUndefined();
    });
  });

  describe("an entry behind a proxy that repeats", () => {
    const reads = { forwardedFor: 1 } as const;
    const pods = proxy({ name: "pods", trust: ["10.0.0.0/16"], reads, repeats: true });
    const behind = (trust: unknown, name = "behind") =>
      proxy({ name, trust: trust as readonly string[], reads });
    const secret = credential("secret", (input) => input.headers.get("x-secret") === "1");
    const inside = behind(["10.0.5.0/24"]);
    const outside = behind(["172.64.0.0/13"], "outside");
    const wayIn = (...members: readonly unknown[]) =>
      oneOf({ name: "way-in", members: members as never });

    it.each<[string, readonly AnyProxy[]]>([
      ["the same ranges", [pods, behind(["10.0.0.0/16"])]],
      ["a part of them", [pods, inside]],
      ["a part of them, and a secret", [pods, behind([ipRanges(["10.0.5.0/24"]), secret])]],
      [
        "a part of them, behind one that isn't required",
        [
          proxy({
            name: "pods",
            trust: ["10.0.0.0/16"],
            reads,
            repeats: true,
            required: false,
          }),
          inside,
        ],
      ],
      ["a part of them, in a list of a oneOf", [wayIn([pods, inside], outside)]],
      ["a part of them, as the first of a oneOf's member", [pods, wayIn(outside, [inside])]],
    ])("is refused when it is trusted by %s", (_, proxies) => {
      expect(() => new Hopwalk({ proxies })).toThrow(
        expect.objectContaining({
          code: ConfigErrorCode.INVALID_OPTION,
          message: expect.stringContaining(
            "behind can never be used, because every address in its trust is also in the trust of pods, which repeats",
          ),
        }),
      );
    });

    it.each<[string, readonly AnyProxy[]]>([
      ["ranges that are only partly inside", [pods, behind(["10.0.5.0/24", "10.9.0.0/16"])]],
      ["a secret alone", [pods, behind(secret)]],
      [
        "a function",
        [
          pods,
          defineProxy({
            name: "behind",
            trust: (at) => at.inRanges(ipRanges(["10.0.5.0/24"])),
            reads,
            read: (at) => at.forwardedFor(1),
          }),
        ],
      ],
      ["a part of them, with another proxy between the two", [pods, outside, inside]],
      ["a part of them, and it is the nearer one", [inside, pods]],
      ["a part of them, on another way", [wayIn(outside, [pods]), inside]],
      [
        "the same ranges, and nothing repeats",
        [behind(["10.0.0.0/16"], "pods"), behind(["10.0.0.0/16"])],
      ],
    ])("starts when it is trusted by %s", (_, proxies) => {
      expect(configErrorCode(() => new Hopwalk({ proxies }))).toBeUndefined();
    });
  });

  it("lets an edge with allowPrivate report a private address", () => {
    const office = proxy({
      name: "office",
      trust: ipRanges(["10.8.0.0/16"]),
      reads: { header: "x-office-client" },
      edge: { allowPrivate: true },
    });
    const who = new Hopwalk({ proxies: [office] }).resolve({
      connection: tcp("10.8.0.1"),
      headers: headersOf({ "x-office-client": "192.168.4.4" }),
    });
    expect(who.client?.ip).toBe("192.168.4.4");
  });

  describe("minimumAssurance", () => {
    const shared = proxy({ name: "shared", trust: ["10.20.0.0/16"], reads: { forwardedFor: 1 } });
    const byFunction = defineProxy({
      name: "by-function",
      trust: (at) => at.inRanges(LB),
      reads: { forwardedFor: 1 },
      read: (at) => at.forwardedFor(1),
    });
    const { STRONG, WEAK } = Assurance;

    it.each<[string, readonly AnyProxy[], unknown, string | undefined]>([
      ["neither of the two", [], "MEDIUM", ConfigErrorCode.INVALID_OPTION],
      ["null", [], null, ConfigErrorCode.INVALID_OPTION],
      ["STRONG without a proxy", [], STRONG, undefined],
      ["STRONG with a proxy that gives it", [alb()], STRONG, undefined],
      ["STRONG where a function decides", [byFunction], STRONG, undefined],
      [
        "STRONG where only a direct visitor has it",
        [acme({ trust: acmeRanges, required: false })],
        STRONG,
        undefined,
      ],
      [
        "STRONG where nobody has it",
        [alb(), acme({ trust: acmeRanges })],
        STRONG,
        ConfigErrorCode.MINIMUM_ASSURANCE_UNREACHABLE,
      ],
      ["WEAK there", [alb(), acme({ trust: acmeRanges })], WEAK, undefined],
      ["nothing there", [alb(), acme({ trust: acmeRanges })], undefined, undefined],
    ])("is %s", (_, proxies, minimumAssurance, code) => {
      const start = () => new Hopwalk({ proxies, minimumAssurance: minimumAssurance as Assurance });
      expect(configErrorCode(start)).toBe(code);
    });

    it("names the proxies whose trust is the reason, and no other", () => {
      const start = () =>
        new Hopwalk({
          proxies: [alb(), shared, acme({ trust: acmeRanges })],
          minimumAssurance: STRONG,
        });
      expect(start).toThrow(
        "because of the trust of shared, acme. If WEAK is enough, as for logs and ordinary rate limits, write Assurance.WEAK. Otherwise give each of them a trust that makes the address STRONG",
      );
    });

    it("says what it can be when it is something else", () => {
      const start = () => new Hopwalk({ minimumAssurance: "MEDIUM" as never });
      expect(start).toThrow("minimumAssurance is Assurance.STRONG or Assurance.WEAK");
    });
  });

  it("refuses a single-header read before a positional proxy unless it appends nothing", () => {
    expect(configErrorCode(() => new Hopwalk({ proxies: [nginx(), alb()] }))).toBe(
      ConfigErrorCode.HEADER_READ_BEFORE_POSITIONAL,
    );
    expect(
      configErrorCode(
        () =>
          new Hopwalk({
            proxies: [nginx({ reads: { header: "x-real-ip", appendsForwardedFor: false } }), alb()],
          }),
      ),
    ).toBeUndefined();
    expect(
      configErrorCode(() => new Hopwalk({ proxies: [alb(), acme({ trust: acmeRanges })] })),
    ).toBeUndefined();
    const both = defineProxy({
      name: "both",
      reads: { headers: ["x-both"], forwardedFor: 1 },
      trust: ["10.0.0.0/8"],
      read: (at) => at.forwardedFor(1),
    });
    expect(configErrorCode(() => new Hopwalk({ proxies: [both, alb()] }))).toBeUndefined();
    const nlb = proxy({ name: "nlb", trust: ["10.10.0.0/16"], reads: { proxyProtocol: true } });
    expect(
      configErrorCode(() => new Hopwalk({ proxies: [nlb, acme({ trust: acmeRanges })] })),
    ).toBeUndefined();
  });

  it.each<[string, Record<string, unknown>, string | undefined]>([
    ["its own code reads", {}, ConfigErrorCode.HEADER_READ_BEFORE_POSITIONAL],
    ["its own code reads, and it appends nothing", { appendsForwardedFor: false }, undefined],
    ["it reads beside its own entry", { forwardedFor: 1 }, undefined],
    ["it reads beside the PROXY protocol", { proxyProtocol: true }, undefined],
    ["isn't there", { values: [] }, undefined],
    [
      "it can read as an address, beside the PROXY protocol",
      { headers: ["x-other"], proxyProtocol: true },
      ConfigErrorCode.HEADER_READ_BEFORE_POSITIONAL,
    ],
  ])("before a positional proxy, looks at a header that %s", (_, reads, code) => {
    const first = defineProxy({
      name: "first",
      trust: ["10.0.0.0/8"],
      reads: { values: ["x-context"], ...reads },
      read: (at) => at.stop("REPORT_MISSING"),
    });
    expect(configErrorCode(() => new Hopwalk({ proxies: [first, alb()] }))).toBe(code);
  });

  describe("a proxy that is read from Forwarded", () => {
    const at = (name: string, second: number, reads: object, extra: object = {}) =>
      proxy({ name, trust: [`10.${second}.0.0/16`], reads, ...extra } as never) as AnyProxy;
    const outer = at("outer", 9, { forwarded: 1 });
    const outerFor = at("outer", 9, { forwardedFor: 1 });
    const own = (reads: object) =>
      defineProxy({
        name: "inner",
        trust: ["10.1.0.0/16"],
        reads: reads as { forwardedFor: 1 },
        read: (context) => context.forwardedFor(1),
      });

    it.each<[string, readonly AnyProxy[], string | undefined]>([
      ["behind another one", [at("inner", 1, { forwarded: 2 }), outer], undefined],
      [
        "behind one that is read from X-Forwarded-For",
        [at("inner", 1, { forwardedFor: 1 }), outer],
        "HEADER_READ_BEFORE_POSITIONAL",
      ],
      [
        "behind one that says it adds nothing to Forwarded",
        [at("inner", 1, { forwardedFor: 1, appendsForwarded: false }), outer],
        undefined,
      ],
      [
        "behind one that is read from a header",
        [at("inner", 1, { header: "x-real-ip" }), outer],
        "HEADER_READ_BEFORE_POSITIONAL",
      ],
      [
        "behind one with a header that adds nothing to X-Forwarded-For, which says nothing about Forwarded",
        [at("inner", 1, { header: "x-real-ip", appendsForwardedFor: false }), outer],
        "HEADER_READ_BEFORE_POSITIONAL",
      ],
      [
        "behind one with a header that adds nothing to either",
        [
          at("inner", 1, {
            header: "x-real-ip",
            appendsForwardedFor: false,
            appendsForwarded: false,
          }),
          outer,
          at("last", 8, { forwarded: 1 }),
        ],
        undefined,
      ],
      ["behind the PROXY protocol", [at("inner", 1, { proxyProtocol: true }), outer], undefined],
      [
        "in front of one that is read from X-Forwarded-For",
        [at("inner", 1, { forwarded: 1 }), outerFor],
        "HEADER_READ_BEFORE_POSITIONAL",
      ],
      [
        "in front of it, when it adds nothing there",
        [at("inner", 1, { forwarded: 1, appendsForwardedFor: false }), outerFor],
        undefined,
      ],
      [
        "behind an edge",
        [at("inner", 1, { forwarded: 1 }, { edge: true }), outer],
        "POSITIONAL_READ_BEYOND",
      ],
      ["both ways, by its own code", [own({ forwardedFor: 1, forwarded: 1 }), outer], undefined],
      [
        "on another way",
        [oneOf({ name: "way-in", members: [at("inner", 1, { forwardedFor: 1 }), outer] })],
        undefined,
      ],
    ])("is right or refused by what stands before it: %s", (_, proxies, code) => {
      expect(configErrorCode(() => new Hopwalk({ proxies }))).toBe(code);
    });

    it("says what to write", () => {
      const inner = at("inner", 1, { forwardedFor: 1 });
      expect(() => new Hopwalk({ proxies: [inner, outer] })).toThrow(
        "inner reads X-Forwarded-For while outer, further out, reads Forwarded by position; read inner with forwarded, or declare appendsForwarded: false if it adds nothing there",
      );
    });
  });

  it("refuses two proxies registering one code with different classes: CODE_CONFLICT, and accepts one class twice", () => {
    const a = defineProxy({
      name: "a",
      reads: { headers: ["x-a"] },
      anomalies: { "gw-mismatch": AnomalyClass.SUSPICIOUS },
      trust: ["10.0.0.0/8"],
      read: (at) => at.header("x-a"),
    });
    const b = defineProxy({
      name: "b",
      reads: { headers: ["x-b"] },
      anomalies: { "gw-mismatch": AnomalyClass.INTEGRITY },
      trust: ["10.1.0.0/16"],
      read: (at) => at.header("x-b"),
    });
    expect(configErrorCode(() => new Hopwalk({ proxies: [a, b] as never }))).toBe(
      ConfigErrorCode.CODE_CONFLICT,
    );
    const c = defineProxy({
      name: "c",
      reads: { headers: ["x-c"] },
      anomalies: { "gw-mismatch": AnomalyClass.SUSPICIOUS },
      trust: ["10.2.0.0/16"],
      read: (at) => at.header("x-c"),
    });
    expect(configErrorCode(() => new Hopwalk({ proxies: [a, c] as never }))).toBeUndefined();
  });

  it.each([
    ["settings that are not an object", "proxies"],
    ["settings that are null", null],
    ["proxies that are not a list", { proxies: "acme" }],
    ["a proxy list item that is not a proxy", { proxies: [{}] }],
    ["a proxy list item that is null", { proxies: [null] }],
    ["a proxy list item that is a proxy's name", { proxies: ["acme"] }],
    ["onWarning that is not a function", { onWarning: "log" }],
  ])("refuses %s: INVALID_OPTION", (_, settings) => {
    expect(configErrorCode(() => new Hopwalk(settings as never))).toBe(
      ConfigErrorCode.INVALID_OPTION,
    );
  });
});
