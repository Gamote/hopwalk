import { describe, expect, it } from "vitest";
import { configErrorCode } from "../test/config-error-code.js";
import { ConfigErrorCode } from "./config-error.js";
import { ConnectionKind, type HopwalkInput } from "./input.js";
import { type IpRanges, ipRanges } from "./ip-ranges.js";
import { specialRanges } from "./ip-special.js";
import {
  credential,
  credentialCheck,
  credentialNames,
  describeTrust,
  exclusiveConnection,
  isCredential,
  planTrust,
  trustAssurances,
} from "./trust.js";

const token = credential("token", (input) => input.headers.get("x-token") === "s");
const other = credential("other", (input) => input.headers.get("x-other") === "s");
const socket = exclusiveConnection("only nginx has access to the socket");
const ranges = ipRanges(["10.0.0.0/8"]);
const otherRanges = ipRanges(["192.168.0.0/16"]);

describe("credential", () => {
  it("names a check and keeps its function", () => {
    expect(token.name).toBe("token");
    expect(isCredential(token)).toBe(true);
    expect(isCredential({ name: "token" })).toBe(false);
    const check = credentialCheck(token as Parameters<typeof credentialCheck>[0]);
    const input: HopwalkInput = {
      connection: { kind: ConnectionKind.UNIX_SOCKET },
      headers: new Headers([["x-token", "s"]]),
    };
    expect(check(input)).toBe(true);
  });

  it("refuses a name that is not a token and a check that is not a function", () => {
    expect(configErrorCode(() => credential("two words", () => true))).toBe(
      ConfigErrorCode.INVALID_NAME,
    );
    expect(configErrorCode(() => credential("x", "yes" as unknown as () => boolean))).toBe(
      ConfigErrorCode.INVALID_TRUST,
    );
  });
});

describe("exclusiveConnection", () => {
  it.each([
    ["no reason", undefined],
    ["an empty reason", ""],
    ["a blank reason", "  "],
    ["an address for a reason", "10.0.0.1"],
    ["a range for a reason", "10.0.0.0/8"],
  ])("refuses %s", (_, reason) => {
    expect(configErrorCode(() => exclusiveConnection(reason as never))).toBe(
      ConfigErrorCode.INVALID_REASON,
    );
  });
});

describe("the trust grammar", () => {
  it("reads every form", () => {
    expect(planTrust(socket, "h")).toEqual({
      kind: "exclusive-connection",
      reason: "only nginx has access to the socket",
    });
    expect(planTrust(ranges, "h")).toEqual({ kind: "ranges", ranges });
    expect(planTrust(["10.0.0.0/8", "fd00::/8"], "h").kind).toBe("ranges");
    expect(planTrust(token, "h")).toEqual({
      kind: "parts",
      ranges: undefined,
      credentials: [token],
    });
    expect(planTrust([ranges, token], "h")).toEqual({
      kind: "parts",
      ranges,
      credentials: [token],
    });
    expect(planTrust([token, other], "h")).toEqual({
      kind: "parts",
      ranges: undefined,
      credentials: [token, other],
    });
    expect(planTrust([token], "h")).toEqual({
      kind: "parts",
      ranges: undefined,
      credentials: [token],
    });
  });

  it("refuses an exclusive connection in any list, before any other code", () => {
    expect(configErrorCode(() => planTrust([socket], "h"))).toBe(
      ConfigErrorCode.CONNECTION_WITH_OTHERS,
    );
    expect(configErrorCode(() => planTrust([socket, "10.0.0.0/8"], "h"))).toBe(
      ConfigErrorCode.CONNECTION_WITH_OTHERS,
    );
    expect(configErrorCode(() => planTrust([socket, token], "h"))).toBe(
      ConfigErrorCode.CONNECTION_WITH_OTHERS,
    );
    expect(configErrorCode(() => planTrust([token, socket], "h"))).toBe(
      ConfigErrorCode.CONNECTION_WITH_OTHERS,
    );
    expect(configErrorCode(() => planTrust(["", socket, ranges, ranges], "h"))).toBe(
      ConfigErrorCode.CONNECTION_WITH_OTHERS,
    );
  });

  it("refuses an empty list of either kind, empty items dropped first", () => {
    expect(configErrorCode(() => planTrust([], "h"))).toBe(ConfigErrorCode.EMPTY_TRUST);
    expect(configErrorCode(() => planTrust(["", " "], "h"))).toBe(ConfigErrorCode.EMPTY_TRUST);
  });

  it("refuses two IpRanges in one list", () => {
    expect(configErrorCode(() => planTrust([ranges, otherRanges, token], "h"))).toBe(
      ConfigErrorCode.TRUST_TWO_RANGE_SETS,
    );
    expect(configErrorCode(() => planTrust([ranges, otherRanges], "h"))).toBe(
      ConfigErrorCode.TRUST_TWO_RANGE_SETS,
    );
  });

  it.each([
    ["a list mixing strings with other values", ["10.0.0.0/8", token]],
    ["a trust list with no credential", [ranges]],
    ["null", null],
    ["undefined", undefined],
    ["a string", "connection"],
    ["an empty string", ""],
    ["an object that only looks like a set", { has: () => true, exclusive: undefined }],
    ["an object that only looks like a credential", { name: "x" }],
    ["an object that only looks like an exclusive connection", { reason: "x" }],
    ["a list holding a lookalike", [token, { name: "x" }]],
  ])("refuses %s as INVALID_TRUST", (_, value) => {
    expect(configErrorCode(() => planTrust(value, "h"))).toBe(ConfigErrorCode.INVALID_TRUST);
  });

  it("checks the width of a special set used to trust, alone or in a list", () => {
    expect(configErrorCode(() => planTrust(specialRanges.classE, "h"))).toBe(
      ConfigErrorCode.RANGE_TOO_WIDE,
    );
    expect(configErrorCode(() => planTrust([specialRanges.multicast, token], "h"))).toBe(
      ConfigErrorCode.RANGE_TOO_WIDE,
    );
    expect(configErrorCode(() => planTrust(specialRanges.sixToFour, "h"))).toBeUndefined();
  });

  it("says to write a list when the ranges are one text", () => {
    const oneText = () => planTrust("10.0.0.0/8,172.16.0.0/12", "nginx");
    expect(configErrorCode(oneText)).toBe(ConfigErrorCode.INVALID_TRUST);
    expect(oneText).toThrow('the trust of nginx is one text; write a list, as in ["10.10.0.0/16"]');
  });

  it("checks the ranges of a string list", () => {
    expect(configErrorCode(() => planTrust(["0.0.0.0/0"], "h"))).toBe(
      ConfigErrorCode.RANGE_TOO_WIDE,
    );
    expect(configErrorCode(() => planTrust(["nope"], "h"))).toBe(ConfigErrorCode.INVALID_RANGE);
  });
});

describe("what a plan rests on", () => {
  it("is weak on shared ranges, strong on exclusive ranges, a credential and an exclusive connection, the strongest part of a list", () => {
    expect(trustAssurances(planTrust(["10.0.0.0/8"], "h"), undefined)).toEqual(["WEAK"]);
    expect(
      trustAssurances(planTrust(ipRanges(["10.0.0.0/8"], { exclusive: "r" }), "h"), undefined),
    ).toEqual(["STRONG"]);
    expect(trustAssurances(planTrust([ranges, token], "h"), undefined)).toEqual(["STRONG"]);
    expect(trustAssurances(planTrust(["10.0.0.0/8"], "h"), "declared")).toEqual(["STRONG"]);
    expect(trustAssurances(planTrust(socket, "h"), undefined)).toEqual(["STRONG"]);
  });

  it("is described with its reasons and scoped credential names", () => {
    expect(
      describeTrust(
        planTrust(ipRanges(["10.0.0.0/8"], { exclusive: "the security group" }), "h"),
        undefined,
        "lb",
      ),
    ).toContain("exclusive: STRONG, because the security group");
    expect(describeTrust(planTrust([ranges, token], "h"), undefined, "edge")).toContain(
      "credential edge.token",
    );
    expect(
      describeTrust(planTrust(["10.0.0.0/8"], "h"), "origin pulls are verified", "x"),
    ).toContain("treated as strong: origin pulls are verified");
    expect(credentialNames(planTrust([token, other], "h"))).toEqual(["token", "other"]);
    expect(describeTrust(planTrust(socket, "h"), undefined, "lb")).toBe(
      "an exclusive connection: STRONG, because only nginx has access to the socket",
    );
    expect(describeTrust(planTrust(token, "h"), undefined, "edge")).toMatch(
      /^credential edge\.token: STRONG/,
    );
    expect(describeTrust(planTrust([ranges, token, other], "h"), undefined, "edge")).toContain(
      "ranges 10.0.0.0/8, shared: WEAK, and credential edge.token, edge.other",
    );
  });

  it("is weak on a copy of a shared set that claims exclusive, as on the set itself", () => {
    const shared = ipRanges(["198.51.100.0/24"]);
    const copy: IpRanges = { ...shared, exclusive: "only our load balancer" };
    expect(trustAssurances(planTrust(copy, "h"), undefined)).toEqual(["WEAK"]);
    expect(describeTrust(planTrust(copy, "h"), undefined, "lb")).toContain("shared: WEAK");
  });
});
