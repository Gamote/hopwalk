import { describe, expect, it, vi } from "vitest";
import { headersOf, tcp } from "../test/walk-helpers.js";
import { type AnyProxy, defineProxy, Hopwalk, type HopwalkWarning, proxy } from "./index.js";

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
      `hopwalk: a request came from 127.0.0.1 with an X-Forwarded-For header, but your settings name no proxy. If a proxy stands in front of your app, every visitor now gets that address, so add the proxy to your settings. A server of yours that calls your API for a visitor is such a proxy too. Until then the address is only WEAK. If nothing of yours stands there, don't add it, because the sender wrote the header. ${link}`,
    ],
    [
      "only an optional one, which this isn't",
      [balancer],
      "10.0.0.5",
      "203.0.113.7",
      `hopwalk: a request came from 10.0.0.5 with an X-Forwarded-For header, but that address isn't in the trust of "load-balancer". If a proxy stands in front of your app, every visitor now gets that address, so add it to that trust, or add the proxy to your settings. A server of yours that calls your API for a visitor is such a proxy too. Until then the address is only WEAK. If nothing of yours stands there, don't add it, because the sender wrote the header. ${link}`,
    ],
    [
      "a second one",
      [balancer],
      "10.10.3.21",
      "203.0.113.7, 10.10.0.9",
      `hopwalk: "load-balancer" reports the private address 10.10.0.9, and X-Forwarded-For has another address before it. If 10.10.0.9 is a proxy of yours, or a server that calls your API for a visitor, every visitor now gets its address, so add it to your settings after "load-balancer". Until then the address is only WEAK. ${link}`,
    ],
    [
      "one between two others",
      [balancer, cdn],
      "10.10.3.21",
      "203.0.113.7, 10.20.0.9",
      `hopwalk: "load-balancer" reports the private address 10.20.0.9, and X-Forwarded-For has another address before it. If 10.20.0.9 is a proxy of yours, or a server that calls your API for a visitor, every visitor now gets its address, so add it to the trust of "cdn", or to your settings after "load-balancer". Until then the address is only WEAK. ${link}`,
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
