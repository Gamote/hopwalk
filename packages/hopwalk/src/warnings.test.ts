import { describe, expect, it, vi } from "vitest";
import { headersOf, tcp } from "../test/walk-helpers.js";
import {
  type AnyProxy,
  defineProxy,
  Hopwalk,
  type HopwalkWarning,
  ipRanges,
  proxy,
} from "./index.js";

type Spec = Parameters<typeof defineProxy>[0];

const broken = new Error("the secret was 12345");
const fails = () => {
  throw broken;
};
const request = () => ({
  connection: tcp("10.20.0.5"),
  headers: headersOf({ "x-gateway-client": "203.0.113.7" }),
});

/** An app with one proxy of its own, and the warnings it gets. */
function gateway(spec: Record<string, unknown>) {
  const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
  const proxy = defineProxy({
    name: "gateway",
    trust: ["10.20.0.0/16"],
    reads: { headers: ["x-gateway-client"] },
    read: (at: { header(name: string): unknown }) => at.header("x-gateway-client"),
    ...spec,
  } as unknown as Spec);
  return { hopwalk: new Hopwalk({ proxies: [proxy], onWarning }), onWarning };
}

describe("a warning", () => {
  it("ends with the link to its code", () => {
    const { hopwalk, onWarning } = gateway({ read: fails });
    hopwalk.resolve(request());
    expect(onWarning.mock.calls[0]?.[0].message).toMatch(
      /\. See https:\/\/github\.com\/Gamote\/hopwalk\/blob\/main\/docs\/reference\/codes\.md#unexpected_error$/,
    );
  });
});

describe("PROXY_NOT_IN_SETTINGS", () => {
  const balancer = proxy({
    name: "load-balancer",
    trust: ["10.10.0.0/16"],
    reads: { forwardedFor: 1 },
    required: false,
  });
  const exclusiveBalancer = proxy({
    name: "load-balancer",
    trust: ipRanges(["10.10.0.0/16"], { exclusive: "only it connects" }),
    reads: { forwardedFor: 1 },
  });
  const declaredBalancer = proxy({
    name: "load-balancer",
    trust: ["10.10.0.0/16"],
    treatAsStrong: "the app's security group admits only the load balancer",
    reads: { forwardedFor: 1 },
  });
  const cdn = proxy({
    name: "cdn",
    trust: ["104.16.0.0/16"],
    reads: { header: "cf-connecting-ip" },
    required: false,
  });
  const link =
    "See https://github.com/Gamote/hopwalk/blob/main/docs/reference/codes.md#proxy_not_in_settings";

  it.each<[string, readonly AnyProxy[], string, string, string]>([
    [
      "no proxy at all",
      [],
      "127.0.0.1",
      "203.0.113.7",
      `hopwalk: a request came from 127.0.0.1 with an X-Forwarded-For header, but not through a proxy that your settings name. If a proxy stands in front of your app, every visitor now gets that address, so add the proxy to your settings, or correct its trust if it is there already. A server of yours that calls your API for a visitor is such a proxy too. Until then the address is only WEAK. If nothing of yours stands there, don't add it, because the sender wrote the header. ${link}`,
    ],
    [
      "only an optional one, which this isn't",
      [balancer],
      "10.0.0.5",
      "203.0.113.7",
      `hopwalk: a request came from 10.0.0.5 with an X-Forwarded-For header, but not through a proxy that your settings name. If a proxy stands in front of your app, every visitor now gets that address, so add the proxy to your settings, or correct its trust if it is there already. A server of yours that calls your API for a visitor is such a proxy too. Until then the address is only WEAK. If nothing of yours stands there, don't add it, because the sender wrote the header. ${link}`,
    ],
    [
      "one more in the same ranges",
      [balancer],
      "10.10.3.21",
      "203.0.113.7, 10.10.0.9",
      `hopwalk: "load-balancer" reports the private address 10.10.0.9, which is in the ranges of its own trust, and X-Forwarded-For has another address before it. If 10.10.0.9 is one more proxy of yours, or a server that calls your API for a visitor, every visitor now gets its address, so set repeats: true on "load-balancer", or correct the trust of its own entry if it has one already. Until then the address is only WEAK. If it is neither, as with Docker's gateway or a Kubernetes node, don't set it, because the sender wrote the header. ${link}`,
    ],
    [
      "the same, where repeats would be refused",
      [exclusiveBalancer],
      "10.10.3.21",
      "203.0.113.7, 10.10.0.9",
      `hopwalk: "load-balancer" reports the private address 10.10.0.9, and X-Forwarded-For has another address before it. If 10.10.0.9 is a proxy of yours, or a server that calls your API for a visitor, every visitor now gets its address, so add it to your settings after "load-balancer", or correct its trust if it is there already. Until then the address is only WEAK. If it is neither, as with Docker's gateway or a Kubernetes node, don't add it, because the sender wrote the header. ${link}`,
    ],
    [
      "the same, where a promise makes the address strong, which may not hold for each machine there",
      [declaredBalancer],
      "10.10.3.21",
      "203.0.113.7, 10.10.0.9",
      `hopwalk: "load-balancer" reports the private address 10.10.0.9, and X-Forwarded-For has another address before it. If 10.10.0.9 is a proxy of yours, or a server that calls your API for a visitor, every visitor now gets its address, so add it to your settings after "load-balancer", or correct its trust if it is there already. Until then the address is only WEAK. If it is neither, as with Docker's gateway or a Kubernetes node, don't add it, because the sender wrote the header. ${link}`,
    ],
    [
      "the same, where the proxy's own code may find the address in another header",
      [
        defineProxy({
          name: "load-balancer",
          trust: ["10.10.0.0/16"],
          reads: { forwardedFor: 1, values: ["x-context"] },
          read: (at) => at.forwardedFor(1),
        }),
      ],
      "10.10.3.21",
      "203.0.113.7, 10.10.0.9",
      `hopwalk: "load-balancer" reports the private address 10.10.0.9, and X-Forwarded-For has another address before it. If 10.10.0.9 is a proxy of yours, or a server that calls your API for a visitor, every visitor now gets its address, so add it to your settings after "load-balancer", or correct its trust if it is there already. Until then the address is only WEAK. If it is neither, as with Docker's gateway or a Kubernetes node, don't add it, because the sender wrote the header. ${link}`,
    ],
    [
      "one between two others",
      [balancer, cdn],
      "10.10.3.21",
      "203.0.113.7, 10.20.0.9",
      `hopwalk: "load-balancer" reports the private address 10.20.0.9, and X-Forwarded-For has another address before it. If 10.20.0.9 is a proxy of yours, or a server that calls your API for a visitor, every visitor now gets its address, so add it to your settings after "load-balancer", or correct its trust if it is there already. Until then the address is only WEAK. If it is neither, as with Docker's gateway or a Kubernetes node, don't add it, because the sender wrote the header. ${link}`,
    ],
  ])("says once what to add: %s", (_, proxies, address, forwardedFor, message) => {
    const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
    const hopwalk = new Hopwalk({ proxies, onWarning });
    for (let request = 0; request < 3; request++)
      hopwalk.resolve({
        connection: tcp(address),
        headers: headersOf({ "x-forwarded-for": forwardedFor }),
      });
    expect(onWarning.mock.calls).toEqual([[{ code: "PROXY_NOT_IN_SETTINGS", message }]]);
  });

  it("names the header that shows it", () => {
    const messages = [
      [],
      [proxy({ name: "lb", trust: ["10.10.0.0/16"], reads: { forwarded: 1 } })],
    ].map((proxies) => {
      const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
      new Hopwalk({ proxies, onWarning }).resolve({
        connection: tcp("10.10.3.21"),
        headers: headersOf({ forwarded: "for=203.0.113.7, for=10.10.0.9" }),
      });
      return onWarning.mock.calls.map(([{ message }]) => message);
    });
    expect(messages).toEqual([
      [expect.stringContaining("came from 10.10.3.21 with a Forwarded header, but not")],
      [
        expect.stringMatching(
          /10\.10\.0\.9, and Forwarded has another address before it.* add it to your settings after "lb"/,
        ),
      ],
    ]);
  });

  it("comes once for each place in the list", () => {
    const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
    const hopwalk = new Hopwalk({ proxies: [balancer], onWarning });
    for (const [address, forwardedFor] of [
      ["10.0.0.5", "203.0.113.7"],
      ["10.10.3.21", "203.0.113.7, 10.10.0.9"],
      ["10.0.0.6", "203.0.113.7"],
      ["10.10.3.21", "203.0.113.7, 10.10.0.8"],
    ] as const)
      hopwalk.resolve({
        connection: tcp(address),
        headers: headersOf({ "x-forwarded-for": forwardedFor }),
      });
    expect(onWarning).toHaveBeenCalledTimes(2);
  });
});

describe("FORWARDED_FOR_TOO_HIGH", () => {
  const adds = (name: string, trust: string, forwardedFor: number) =>
    proxy({ name, trust: [trust], reads: { forwardedFor } });
  const balancer = (forwardedFor: number) => adds("load-balancer", "10.10.0.0/16", forwardedFor);
  const text = (name: string, sent: string, declared: number) =>
    `hopwalk: "${name}" sent ${sent} in X-Forwarded-For, but forwardedFor: ${declared} says that it adds ${declared}. Write the number of addresses that your proxy adds. Until then, a visitor who sends a made-up X-Forwarded-For can choose their address. See https://github.com/Gamote/hopwalk/blob/main/docs/reference/codes.md#forwarded_for_too_high`;

  it.each<[string, readonly AnyProxy[], string | undefined, readonly string[]]>([
    ["one of two", [balancer(2)], "203.0.113.7", [text("load-balancer", "1 address", 2)]],
    ["two of three", [balancer(3)], "a, b", []],
    [
      "enough, where the app's own read still finds the report missing",
      [
        defineProxy({
          name: "picky",
          trust: ["10.10.0.0/16"],
          reads: { forwardedFor: 2 },
          read: (at) => at.stop("REPORT_MISSING"),
        }),
      ],
      "203.0.113.7, 10.20.0.9",
      [],
    ],
    [
      "two of three, both addresses",
      [balancer(3)],
      "203.0.113.7, 10.20.0.9",
      [text("load-balancer", "2 addresses", 3)],
    ],
    [
      "one of two, with a port",
      [balancer(2)],
      "203.0.113.7:4711",
      [text("load-balancer", "1 address", 2)],
    ],
    [
      "one of two at the second proxy",
      [balancer(1), adds("cdn", "104.16.0.0/16", 2)],
      "203.0.113.7, 104.16.0.9",
      [text("cdn", "1 address", 2)],
    ],
    ["enough", [balancer(2)], "203.0.113.7, 10.20.0.9", []],
    ["none, as in a health check", [balancer(2)], undefined, []],
    ["an empty header", [balancer(2)], "", []],
    [
      "none for the second proxy, which calls for itself",
      [balancer(1), adds("cdn", "104.16.0.0/16", 2)],
      "104.16.0.9",
      [],
    ],
    ["a stranger, who isn't the proxy", [adds("elsewhere", "10.99.0.0/16", 2)], "203.0.113.7", []],
  ])(
    "says once for each proxy what the number should be: %s",
    (_, proxies, forwardedFor, messages) => {
      const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
      const hopwalk = new Hopwalk({ proxies, onWarning });
      for (let request = 0; request < 3; request++)
        hopwalk.resolve({
          connection: tcp("10.10.3.21"),
          headers: headersOf(forwardedFor === undefined ? {} : { "x-forwarded-for": forwardedFor }),
        });
      expect(onWarning.mock.calls).toEqual(
        messages.map((message) => [{ code: "FORWARDED_FOR_TOO_HIGH", message }]),
      );
    },
  );

  it("comes for Forwarded too, and names its setting", () => {
    const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
    const lb = proxy({ name: "lb", trust: ["10.10.0.0/16"], reads: { forwarded: 2 } });
    const hopwalk = new Hopwalk({ proxies: [lb], onWarning });
    for (const forwarded of ["for=_hidden", "for=203.0.113.7", "for=203.0.113.7, for=10.0.0.9"])
      hopwalk.resolve({ connection: tcp("10.10.3.21"), headers: headersOf({ forwarded }) });
    expect(onWarning.mock.calls.map(([{ message }]) => message)).toEqual([
      `hopwalk: "lb" sent 1 address in Forwarded, but forwarded: 2 says that it adds 2. Write the number of addresses that your proxy adds. Until then, a visitor who sends a made-up Forwarded can choose their address. See https://github.com/Gamote/hopwalk/blob/main/docs/reference/codes.md#forwarded_for_too_high`,
    ]);
  });
});

describe("UNEXPECTED_ERROR", () => {
  it.each([
    ["the trust function of gateway", { trust: fails }],
    ["the read function of gateway", { read: fails }],
    ["the view function of gateway", { view: fails }],
    ["the required function of gateway", { trust: ["10.99.0.0/16"], required: fails }],
    [
      "the credential token of gateway",
      {
        credentials: ["token"],
        trust: (at: { credential(name: string, check: () => boolean): unknown }) =>
          at.credential("token", fails),
      },
    ],
  ])("passes on what %s threw, once, and keeps its text out of the message", (where, spec) => {
    const { hopwalk, onWarning } = gateway(spec);
    hopwalk.resolve(request());
    hopwalk.resolve(request());
    expect(onWarning.mock.calls).toEqual([
      [{ code: "UNEXPECTED_ERROR", message: expect.stringContaining(where), error: broken }],
    ]);
    expect(onWarning.mock.calls[0]?.[0].message).not.toContain("12345");
  });

  it.each([
    [
      "returns a promise",
      { trust: async () => undefined },
      /trust function of gateway returned a promise/,
    ],
    [
      "returns a check it made itself",
      { trust: () => ({}) },
      /trust function of gateway must return/,
    ],
    [
      "returns an address instead of a report",
      { read: () => "203.0.113.7" },
      /read function of gateway must return/,
    ],
    [
      "reads a header it didn't declare",
      { read: (at: { header(name: string): unknown }) => at.header("x-other") },
      /x-other is not declared/,
    ],
    [
      "reports a number as the address",
      { read: (at: { report(address: unknown): unknown }) => at.report(4711) },
      /at\.report takes the address as text/,
    ],
    [
      "reports an address of its own in a proxy that repeats",
      {
        trust: ["10.20.0.0/16"],
        reads: { forwardedFor: 1 },
        repeats: true,
        read: (at: { report(address: unknown): unknown }) => at.report("10.20.0.9"),
      },
      /a proxy that repeats reads its address with at\.forwardedFor\(1\)/,
    ],
  ])("says what is wrong when a function %s", (_, spec, expected) => {
    const { hopwalk, onWarning } = gateway(spec);
    hopwalk.resolve(request());
    expect(onWarning.mock.calls.map(([warning]) => String(warning.error))).toEqual([
      expect.stringMatching(expected),
    ]);
  });

  it("passes on what the request's headers threw", () => {
    const { hopwalk, onWarning } = gateway({});
    hopwalk.resolve({ connection: tcp("10.20.0.5"), headers: { get: fails } });
    expect(onWarning.mock.calls.map(([{ code, error }]) => [code, (error as Error).cause])).toEqual(
      [["UNEXPECTED_ERROR", broken]],
    );
  });

  it("reports every function that fails, not only the first", () => {
    const { hopwalk, onWarning } = gateway({ view: fails });
    hopwalk.resolve(request());
    hopwalk.resolve({ connection: tcp("10.20.0.5"), headers: { get: fails } });
    expect(onWarning).toHaveBeenCalledTimes(2);
  });
});
