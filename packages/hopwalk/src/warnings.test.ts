import { describe, expect, it, vi } from "vitest";
import { headersOf, tcp } from "../test/walk-helpers.js";
import { defineProxy, Hopwalk, type HopwalkWarning } from "./index.js";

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
