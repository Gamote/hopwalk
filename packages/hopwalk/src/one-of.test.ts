import { describe, expect, it } from "vitest";
import { configErrorCode } from "../test/config-error-code.js";
import { ConfigErrorCode, oneOf, proxy } from "./index.js";

describe("oneOf checks its members", () => {
  const a = proxy({ name: "a", trust: ["10.0.0.0/8"], reads: { header: "x-a" } });
  const b = proxy({ name: "b", trust: ["10.0.0.0/8"], reads: { header: "x-b" } });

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
