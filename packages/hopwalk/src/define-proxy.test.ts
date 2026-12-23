import { describe, expect, it } from "vitest";
import { configErrorCode } from "../test/config-error-code.js";
import {
  AnomalyClass,
  ConfigErrorCode,
  credential,
  defineProxy,
  exclusiveConnection,
  ipRanges,
  oneOf,
  proxy,
  StopReason,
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
const loose = (spec: Record<string, unknown>) =>
  defineProxy({ ...base, ...spec } as unknown as Spec);

describe("defineProxy checks its declarations when it is called", () => {
  it.each([
    ["a name that is not a token", { name: "two words" }, ConfigErrorCode.INVALID_NAME],
    ["the name connection", { name: "connection" }, ConfigErrorCode.DUPLICATE_NAME],
    ["no reads", { reads: undefined }, ConfigErrorCode.INVALID_OPTION],
    ["reads that are null", { reads: null }, ConfigErrorCode.INVALID_OPTION],
    [
      "a header list that is a single name",
      { reads: { headers: "x-gateway-client" } },
      ConfigErrorCode.INVALID_OPTION,
    ],
    [
      "proxyProtocol that is not a boolean",
      { reads: { proxyProtocol: "yes" } },
      ConfigErrorCode.INVALID_OPTION,
    ],
    [
      "a header name that is not a token",
      { reads: { headers: ["x gateway"] } },
      ConfigErrorCode.INVALID_NAME,
    ],
    [
      "x-forwarded-for as a single header",
      { reads: { headers: ["X-Forwarded-For"] } },
      ConfigErrorCode.FORWARDED_FOR_AS_SINGLE_HEADER,
    ],
    [
      "x-forwarded-for as text",
      { reads: { headers: ["x-gateway-client"], values: ["X-Forwarded-For"] } },
      ConfigErrorCode.FORWARDED_FOR_AS_SINGLE_HEADER,
    ],
    ...[0, 1.5, "1"].map((forwarded): [string, Record<string, unknown>, string] => [
      `forwarded: ${JSON.stringify(forwarded)}`,
      { reads: { forwarded } },
      ConfigErrorCode.INVALID_OPTION,
    ]),
    [
      "appendsForwarded: true",
      { reads: { forwardedFor: 1, appendsForwarded: true } },
      ConfigErrorCode.INVALID_OPTION,
    ],
    [
      "forwarded beside appendsForwarded: false",
      { reads: { forwarded: 1, appendsForwarded: false } },
      ConfigErrorCode.CONTRADICTORY_READS,
    ],
    [
      "a protocol header that is not a token",
      { reads: { headers: ["x-gateway-client"], protocol: "x-forwarded-proto: https" } },
      ConfigErrorCode.INVALID_NAME,
    ],
    [
      "a protocol header that is not a text",
      { reads: { headers: ["x-gateway-client"], protocol: true } },
      ConfigErrorCode.INVALID_NAME,
    ],
    [
      "a host header that is not a token",
      { reads: { headers: ["x-gateway-client"], host: "https://shop.example" } },
      ConfigErrorCode.INVALID_NAME,
    ],
    [
      "a protocol that is not a function",
      { protocol: "x-forwarded-proto" },
      ConfigErrorCode.INVALID_OPTION,
    ],
    ["forwardedFor of zero", { reads: { forwardedFor: 0 } }, ConfigErrorCode.INVALID_OPTION],
    [
      "forwardedFor that is not an integer",
      { reads: { forwardedFor: 1.5 } },
      ConfigErrorCode.INVALID_OPTION,
    ],
    [
      "appendsForwardedFor: true",
      { reads: { headers: ["x-a"], appendsForwardedFor: true } },
      ConfigErrorCode.INVALID_OPTION,
    ],
    [
      "appendsForwardedFor: false beside forwardedFor",
      { reads: { forwardedFor: 1, appendsForwardedFor: false } },
      ConfigErrorCode.CONTRADICTORY_READS,
    ],
    [
      "a core anomaly code",
      { anomalies: { REPORT_MISSING: AnomalyClass.SUSPICIOUS } },
      ConfigErrorCode.CODE_CONFLICT,
    ],
    [
      "an unknown class",
      { anomalies: { "gw-mismatch": "warning" } },
      ConfigErrorCode.INVALID_OPTION,
    ],
    ["anomalies that are null", { anomalies: null }, ConfigErrorCode.INVALID_OPTION],
    [
      "a code that is not a token",
      { anomalies: { "gw mismatch": AnomalyClass.INFO } },
      ConfigErrorCode.INVALID_NAME,
    ],
    [
      "a core stop reason",
      { reasons: [StopReason.STARTED_AT_PROXY] },
      ConfigErrorCode.CODE_CONFLICT,
    ],
    [
      "a reason declared twice",
      { reasons: ["outside", "outside"] },
      ConfigErrorCode.DUPLICATE_NAME,
    ],
    [
      "a credential declared twice",
      { credentials: ["token", "token"] },
      ConfigErrorCode.DUPLICATE_NAME,
    ],
    [
      "two credentials with one name in a trust list",
      { trust: [credential("token", () => true), credential("token", () => true)] },
      ConfigErrorCode.DUPLICATE_NAME,
    ],
    [
      "a credential that is not a token",
      { credentials: ["a token"] },
      ConfigErrorCode.INVALID_NAME,
    ],
    ["no trust", { trust: undefined }, ConfigErrorCode.INVALID_TRUST],
    [
      "treatAsStrong with a trust function",
      { treatAsStrong: "declared" },
      ConfigErrorCode.INVALID_OPTION,
    ],
    ["a read that is not a function", { read: "x-gateway-client" }, ConfigErrorCode.INVALID_OPTION],
    ["a view that is not a function", { view: {} }, ConfigErrorCode.INVALID_OPTION],
    ["edge: false", { edge: false }, ConfigErrorCode.INVALID_OPTION],
    ["edge: null", { edge: null }, ConfigErrorCode.INVALID_OPTION],
    [
      "edge: { allowPrivate: false }",
      { edge: { allowPrivate: false } },
      ConfigErrorCode.INVALID_OPTION,
    ],
    [
      "required that is not a boolean or a function",
      { required: "yes" },
      ConfigErrorCode.INVALID_OPTION,
    ],
    [
      "healthCheck with proxyProtocol",
      { reads: { proxyProtocol: true }, healthCheck: { userAgent: "Probe/1" } },
      ConfigErrorCode.HEALTH_CHECK_WITH_PROXY_PROTOCOL,
    ],
    [
      "healthCheck on a proxy that forwards no address",
      { reads: { values: ["x-a"] }, healthCheck: { userAgent: "Probe/1" } },
      ConfigErrorCode.INVALID_HEALTH_CHECK,
    ],
    ["healthCheck: null", { healthCheck: null }, ConfigErrorCode.INVALID_OPTION],
    [
      "a healthCheck that is a User-Agent alone",
      { healthCheck: "Probe/1" },
      ConfigErrorCode.INVALID_OPTION,
    ],
    [
      "an unknown whenNotFirst",
      { healthCheck: { userAgent: "Probe/1", whenNotFirst: "refuse" } },
      ConfigErrorCode.INVALID_OPTION,
    ],
  ])("refuses %s", (_, spec, code) => {
    expect(configErrorCode(() => loose(spec))).toBe(code);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
  ])("refuses a spec that is %s", (_, spec) => {
    expect(configErrorCode(() => defineProxy(spec as unknown as Spec))).toBe(
      ConfigErrorCode.INVALID_OPTION,
    );
  });

  it.each([
    ["empty", ""],
    ["a comma", "Probe/1, Probe/2"],
    ["a leading space", " Probe/1"],
    ["a trailing tab", "Probe/1\t"],
    ["a control character", "Probe/\u00011"],
    ["a character outside visible ASCII", "Probé/1"],
    ["not text", 42],
  ])(
    "refuses a health check User-Agent with %s: it could never match (INVALID_HEALTH_CHECK)",
    (_, userAgent) => {
      expect(configErrorCode(() => loose({ healthCheck: { userAgent } }))).toBe(
        ConfigErrorCode.INVALID_HEALTH_CHECK,
      );
    },
  );

  it("accepts a User-Agent with inner spaces", () => {
    expect(
      configErrorCode(() =>
        loose({ healthCheck: { userAgent: "Mozilla/5.0 (compatible; Probe/1)" } }),
      ),
    ).toBeUndefined();
  });

  describe("repeats", () => {
    const set = ipRanges(["10.0.0.0/16"]);
    const exclusive = ipRanges(["10.0.0.0/16"], { exclusive: "only the ingress connects" });
    const secret = credential("secret", () => true);
    const repeating = {
      name: "cluster",
      trust: set,
      reads: { forwardedFor: 1 },
      repeats: true,
      read: (at: { forwardedFor(entries: number): never }) => at.forwardedFor(1),
    };
    const make = (spec: Record<string, unknown>) =>
      defineProxy({ ...repeating, ...spec } as unknown as Spec);
    const RANGES_ALONE = "its trust has to be ranges and nothing else";
    const ONE_EACH = "it has to read one address for each proxy";

    it.each<[string, Record<string, unknown>, string]>([
      ["exclusive ranges", { trust: exclusive }, "exclusive isn't enough for it"],
      [
        "exclusive ranges and treatAsStrong",
        { trust: exclusive, treatAsStrong: "only our proxies are there" },
        "exclusive isn't enough for it",
      ],
      ["a secret", { trust: secret }, RANGES_ALONE],
      ["ranges and a secret", { trust: [set, secret] }, RANGES_ALONE],
      ["a connection", { trust: exclusiveConnection("only nginx has the socket") }, RANGES_ALONE],
      ["a trust function", { trust: base.trust }, RANGES_ALONE],
      ["two addresses for each", { reads: { forwardedFor: 2 } }, ONE_EACH],
      ["a header", { reads: { headers: ["x-real-ip"] } }, ONE_EACH],
      ["Forwarded", { reads: { forwarded: 1 } }, ONE_EACH],
      ["Forwarded as well", { reads: { forwarded: 1, forwardedFor: 1 } }, ONE_EACH],
      ["a header as well", { reads: { headers: ["x-real-ip"], forwardedFor: 1 } }, ONE_EACH],
      ["the PROXY protocol", { reads: { proxyProtocol: true } }, ONE_EACH],
      ["the PROXY protocol as well", { reads: { proxyProtocol: true, forwardedFor: 1 } }, ONE_EACH],
      ["a value that is no boolean", { repeats: "true" }, "repeats of cluster must be a boolean"],
    ])("is refused with %s", (_, spec, message) => {
      expect(configErrorCode(() => make(spec))).toBe(ConfigErrorCode.INVALID_OPTION);
      expect(() => make(spec)).toThrow(message);
    });

    it.each<[string, Record<string, unknown>]>([
      ["ranges and treatAsStrong", { treatAsStrong: "only our proxies are there" }],
      ["text to read beside the address", { reads: { forwardedFor: 1, values: ["x-id"] } }],
      ["repeats: false, whatever the rest", { repeats: false, trust: secret }],
    ])("is accepted with %s", (_, spec) => {
      expect(configErrorCode(() => make(spec))).toBeUndefined();
    });
  });

  it("refuses a treatAsStrong reason that is empty or an address", () => {
    expect(configErrorCode(() => loose({ trust: gatewayRanges, treatAsStrong: "" }))).toBe(
      ConfigErrorCode.INVALID_REASON,
    );
    expect(
      configErrorCode(() => loose({ trust: gatewayRanges, treatAsStrong: "10.0.0.0/8" })),
    ).toBe(ConfigErrorCode.INVALID_REASON);
  });

  it("checks trust with the grammar and declares its credentials", () => {
    expect(
      configErrorCode(() =>
        loose({ trust: [exclusiveConnection("only nginx has access to the socket")] }),
      ),
    ).toBe(ConfigErrorCode.CONNECTION_WITH_OTHERS);
    const token = credential("token", () => true);
    expect(configErrorCode(() => loose({ trust: token, credentials: ["token"] }))).toBe(
      ConfigErrorCode.DUPLICATE_NAME,
    );
  });
});

/** What a handle carries under its symbol keys. */
const carried = (handle: object) =>
  Object.getOwnPropertySymbols(handle).map((key) => (handle as Record<symbol, unknown>)[key]);

describe("a proxy handle", () => {
  const ranges = ["10.0.0.0/8"];
  it.each([
    [
      "defineProxy",
      defineProxy({
        name: "gateway",
        reads: { forwardedFor: 1 },
        trust: ranges,
        read: (at) => at.forwardedFor(1),
      }),
    ],
    [
      "oneOf",
      oneOf({
        name: "either",
        members: [
          proxy({ name: "a", trust: ranges, reads: { header: "x-a" } }),
          proxy({ name: "b", trust: ["172.16.0.0/12"], reads: { header: "x-b" } }),
        ],
      }),
    ],
  ])("from %s cannot be changed, nor the definition it carries", (_, handle) => {
    expect(Object.isFrozen(handle)).toBe(true);
    expect(carried(handle).every((definition) => Object.isFrozen(definition))).toBe(true);
  });

  it("keeps its reads frozen", () => {
    const [definition] = carried(
      proxy({ name: "gateway", trust: ranges, reads: { forwardedFor: 1 } }),
    ) as [{ reads: object }];
    expect(Object.isFrozen(definition.reads)).toBe(true);
  });
});
