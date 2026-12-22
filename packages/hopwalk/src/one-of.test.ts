import { describe, expect, it } from "vitest";
import { configErrorCode } from "../test/config-error-code.js";
import {
  ConfigErrorCode,
  credential,
  defineProxy,
  exclusiveConnection,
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
  const bySecret = (name: string) =>
    proxy({ name, trust: [credential("secret", () => true)], reads });
  const byFunction = (name: string) =>
    defineProxy({
      name,
      trust: (at) => at.inRanges(ipRanges(["10.10.0.0/16"])),
      reads,
      read: (at) => at.forwardedFor(1),
    });
  const onSocket = (name: string) =>
    proxy({ name, trust: exclusiveConnection(`only ${name} has access to the socket`), reads });
  const wide = known("wide", ["10.10.0.0/16"]);
  const lower = known("lower", ["10.10.0.0/17", "192.0.2.0/25"]);
  const upper = known("upper", ["10.10.128.0/17", "192.0.2.128/25"]);

  it.each<[string, readonly unknown[], member: string, others: string]>([
    ["the same ranges", [wide, known("other", ["10.10.0.0/16"])], "wide", "other"],
    ["a part of them", [wide, known("other", ["10.10.5.0/24"])], "other", "wide"],
    [
      "a part of one of them",
      [known("other", ["10.10.5.0/24"]), known("more", ["192.0.2.0/24", "10.10.0.0/16"])],
      "other",
      "more",
    ],
    [
      "the same ones, exclusive",
      [wide, known("other", ipRanges(["10.10.0.0/16"], { exclusive: "only it connects" }))],
      "wide",
      "other",
    ],
    [
      "the same ones, cut in another way",
      [known("other", ["10.10.0.0/17", "10.10.128.0/18", "10.10.192.0/18", "::1"]), wide],
      "wide",
      "other",
    ],
    [
      "those of the first proxy in a list",
      [[wide, known("cdn", ["198.51.100.0/24"])], known("other", ["10.10.5.0/24"])],
      "other",
      "wide",
    ],
    ["the same ones, and a secret only for this one", [wide, withSecret("a")], "a", "wide"],
    [
      "those of several others together, which are named without the rest",
      [known("office", ["10.10.7.0/24", "10.20.0.0/16"]), lower, upper, wide],
      "wide",
      "lower or upper",
    ],
    [
      "those of several others together, and a secret only for this one",
      [lower, withSecret("a"), upper],
      "a",
      "lower or upper",
    ],
  ])("is refused: %s", (_, members, member, others) => {
    expect(() => oneOf({ name: "way-in", members: members as never })).toThrow(
      expect.objectContaining({
        code: ConfigErrorCode.ONE_OF_MEMBER_UNREACHABLE,
        message: expect.stringContaining(
          `${member} in way-in can never be chosen, because every address in its trust is also in the trust of ${others};`,
        ),
      }),
    );
  });

  it.each<[string, readonly unknown[], required?: boolean]>([
    ["alone", [onSocket("a"), onSocket("b")]],
    ["with one that has ranges", [onSocket("a"), wide, onSocket("b")]],
    ["with one that has a function", [byFunction("other"), onSocket("a"), onSocket("b")]],
    ["where a request may skip them", [onSocket("a"), onSocket("b")], false],
    ["each first in a list", [[onSocket("a"), wide], [onSocket("b")]]],
  ])("is refused when two have an exclusive connection: %s", (_, members, required) => {
    expect(() => oneOf({ name: "way-in", members: members as never, required })).toThrow(
      expect.objectContaining({
        code: ConfigErrorCode.ONE_OF_MEMBER_UNREACHABLE,
        message: expect.stringContaining("a and b in way-in can never be chosen"),
      }),
    );
  });

  it.each<[string, readonly unknown[]]>([
    ["an exclusive connection before ranges", [onSocket("a"), wide]],
    ["an exclusive connection after ranges", [wide, onSocket("a")]],
    ["an exclusive connection and a function", [onSocket("a"), byFunction("other")]],
    ["an exclusive connection, and ranges with a secret", [onSocket("a"), withSecret("b")]],
    ["an exclusive connection, and a secret alone", [onSocket("a"), bySecret("b")]],
    ["an exclusive connection further out", [[wide, onSocket("b")], onSocket("a")]],
    ["ranges that overlap in part", [wide, known("other", ["10.10.5.0/24", "10.20.0.0/16"])]],
    ["a lower half that is missing", [wide, known("other", ["10.10.128.0/17", "192.0.2.1"])]],
    [
      "a last quarter that is missing",
      [wide, known("other", ["10.10.0.0/17", "10.10.128.0/18", "192.0.2.1"])],
    ],
    ["the same ranges and a secret for each", [withSecret("a"), withSecret("b")]],
    ["a secret and a part of its ranges", [known("other", ["10.10.0.0/17"]), withSecret("a")]],
    [
      "several others that leave a part to it",
      [lower, known("other", ["10.10.128.0/18", "192.0.2.128/25"]), wide],
    ],
    [
      "several others, one of them with a secret",
      [lower, withSecret("a"), known("middle", ["10.10.64.0/18", "10.10.128.0/18"])],
    ],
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
