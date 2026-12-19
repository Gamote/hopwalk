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
  });

  it("refuses a member that is not a single proxy", () => {
    const inner = oneOf({ name: "inner", members: [a, b] });
    const c = proxy({ name: "c", trust: ["10.0.0.0/8"], reads: { header: "x-c" } });
    expect(configErrorCode(() => oneOf({ name: "outer", members: [inner, c] }))).toBe(
      ConfigErrorCode.INVALID_OPTION,
    );
    expect(configErrorCode(() => oneOf({ name: "outer", members: [{}, c] as never }))).toBe(
      ConfigErrorCode.INVALID_OPTION,
    );
  });
});
