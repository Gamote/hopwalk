import { describe, expect, it } from "vitest";
import { configErrorCode } from "../test/config-error-code.js";
import {
  ConfigErrorCode,
  credential,
  defineProxy,
  type IpRanges,
  ipRanges,
  oneOf,
  proxy,
} from "./index.js";

describe("oneOf checks its members", () => {
  const a = proxy({ name: "a", trust: ["10.0.0.0/8"], reads: { header: "x-a" } });
  const b = proxy({ name: "b", trust: ["172.16.0.0/12"], reads: { header: "x-b" } });

  it("refuses options that are not an object, and members that are not a list", () => {
    expect(configErrorCode(() => oneOf(null as never))).toBe(ConfigErrorCode.INVALID_OPTION);
    expect(configErrorCode(() => oneOf(undefined as never))).toBe(ConfigErrorCode.INVALID_OPTION);
    expect(configErrorCode(() => oneOf({ name: "cdn", members: a } as never))).toBe(
      ConfigErrorCode.INVALID_OPTION,
    );
  });

  it("refuses fewer than two members", () => {
    expect(configErrorCode(() => oneOf({ name: "cdn", members: [a] as never }))).toBe(
      ConfigErrorCode.ONE_OF_TOO_SMALL,
    );
    expect(configErrorCode(() => oneOf({ name: "cdn", members: [] as never }))).toBe(
      ConfigErrorCode.ONE_OF_TOO_SMALL,
    );
    expect(() => oneOf({ name: "cdn", members: [[a, b]] as never })).toThrow(
      "a list is one member, with its proxies one behind the other",
    );
  });

  it("refuses a gap between two members, which no request could get past", () => {
    const members = Object.assign([a], { 2: b });
    expect(configErrorCode(() => oneOf({ name: "cdn", members: members as never }))).toBe(
      ConfigErrorCode.INVALID_OPTION,
    );
  });

  it("refuses a member with its own required", () => {
    const own = proxy({
      name: "c",
      trust: ["10.0.0.0/8"],
      reads: { header: "x-c" },
      required: false,
    });
    expect(configErrorCode(() => oneOf({ name: "cdn", members: [a, own] }))).toBe(
      ConfigErrorCode.ONE_OF_MEMBER_REQUIRED,
    );
    expect(configErrorCode(() => oneOf({ name: "cdn", members: [a, [own, b]] }))).toBe(
      ConfigErrorCode.ONE_OF_MEMBER_REQUIRED,
    );
    expect(configErrorCode(() => oneOf({ name: "cdn", members: [a, [b, own]] }))).toBeUndefined();
  });

  it("refuses a repeated name, the position's included, and the name connection", () => {
    expect(configErrorCode(() => oneOf({ name: "cdn", members: [a, a] as never }))).toBe(
      ConfigErrorCode.DUPLICATE_NAME,
    );
    expect(configErrorCode(() => oneOf({ name: "a", members: [a, b] as never }))).toBe(
      ConfigErrorCode.DUPLICATE_NAME,
    );
    expect(configErrorCode(() => oneOf({ name: "connection", members: [a, b] } as never))).toBe(
      ConfigErrorCode.DUPLICATE_NAME,
    );
    const c = proxy({ name: "c", trust: ["192.0.2.1"], reads: { header: "x-c" } });
    const twice = [
      [a, c],
      [b, c],
    ];
    expect(configErrorCode(() => oneOf({ name: "cdn", members: twice as never }))).toBe(
      ConfigErrorCode.DUPLICATE_NAME,
    );
  });

  const inner = oneOf({ name: "inner", members: [a, b] });
  const c = proxy({ name: "c", trust: ["192.0.2.1"], reads: { header: "x-c" } });
  it.each<[string, unknown, string]>([
    ["a oneOf", inner, "a member of outer begins with the oneOf inner"],
    ["a list that begins with a oneOf", [inner], "a member of outer begins with the oneOf inner"],
    ["an empty list", [], "a member of outer is an empty list"],
    ["something else", {}, "a member of outer is neither a proxy nor a list of proxies"],
    ["a list in a list", [[a]], "a member of outer is neither a proxy nor a list of proxies"],
    [
      "a gap in a list",
      Object.assign([a], { 2: b }),
      "a member of outer is neither a proxy nor a list of proxies",
    ],
  ])("refuses a member that is %s", (_, member, message) => {
    const make = () => oneOf({ name: "outer", members: [member, c] as never });
    expect(make).toThrow(
      expect.objectContaining({
        code: ConfigErrorCode.INVALID_OPTION,
        message: expect.stringContaining(message),
      }),
    );
  });
});

describe("a member of a oneOf that can never be chosen", () => {
  const reads = { forwardedFor: 1 } as const;
  const known = (name: string, trust: readonly string[] | IpRanges) =>
    proxy({ name, trust, reads });
  const withSecret = (name: string) =>
    proxy({
      name,
      trust: [
        ipRanges(["10.10.0.0/16"]),
        credential("secret", (input) => input.headers.get("x-secret") === name),
      ],
      reads,
    });
  const byFunction = (name: string) =>
    defineProxy({
      name,
      trust: (at) => at.inRanges(ipRanges(["10.10.0.0/16"])),
      reads,
      read: (at) => at.forwardedFor(1),
    });
  const wide = known("wide", ["10.10.0.0/16"]);

  it.each<[string, readonly unknown[], string]>([
    ["the same ranges", [wide, known("other", ["10.10.0.0/16"])], "wide in way-in"],
    ["a part of them", [wide, known("other", ["10.10.5.0/24"])], "other in way-in"],
    [
      "a part of one of them",
      [known("other", ["10.10.5.0/24"]), known("more", ["192.0.2.0/24", "10.10.0.0/16"])],
      "other in way-in",
    ],
    [
      "the same ones, exclusive",
      [wide, known("other", ipRanges(["10.10.0.0/16"], { exclusive: "only it connects" }))],
      "wide in way-in",
    ],
    [
      "the same ones, cut in another way",
      [known("other", ["10.10.0.0/17", "10.10.128.0/18", "10.10.192.0/18", "::1"]), wide],
      "wide in way-in",
    ],
    [
      "those of the first proxy in a list",
      [[wide, known("cdn", ["198.51.100.0/24"])], known("other", ["10.10.5.0/24"])],
      "other in way-in",
    ],
  ])("is refused: %s", (_, members, named) => {
    expect(() => oneOf({ name: "way-in", members: members as never })).toThrow(
      expect.objectContaining({
        code: ConfigErrorCode.ONE_OF_MEMBER_UNREACHABLE,
        message: expect.stringContaining(`${named} can never be chosen`),
      }),
    );
  });

  it.each<[string, readonly unknown[]]>([
    ["ranges that overlap in part", [wide, known("other", ["10.10.5.0/24", "10.20.0.0/16"])]],
    ["a lower half that is missing", [wide, known("other", ["10.10.128.0/17", "192.0.2.1"])]],
    [
      "a last quarter that is missing",
      [wide, known("other", ["10.10.0.0/17", "10.10.128.0/18", "192.0.2.1"])],
    ],
    ["the same ranges and a secret for each", [withSecret("a"), withSecret("b")]],
    ["the same ranges and a secret for one", [wide, withSecret("a")]],
    ["the same ranges in a function", [wide, byFunction("other")]],
    [
      "the same ranges further out",
      [
        [wide, known("cdn", ["198.51.100.0/24"])],
        [known("other", ["10.20.0.0/16"]), known("cdn-too", ["198.51.100.0/24"])],
      ],
    ],
  ])("isn't seen in %s", (_, members) => {
    expect(
      configErrorCode(() => oneOf({ name: "way-in", members: members as never })),
    ).toBeUndefined();
  });
});
