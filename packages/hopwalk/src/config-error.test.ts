import { describe, expect, it } from "vitest";
import { ConfigErrorCode, HopwalkConfigError } from "./index.js";

describe("HopwalkConfigError", () => {
  it.each([
    ["an example", "hopwalk: an example"],
    ["hopwalk: an example", "hopwalk: an example"],
  ])("gives %j the prefix hopwalk: once", (message, expected) => {
    expect(new HopwalkConfigError(ConfigErrorCode.INVALID_OPTION, message).message).toBe(expected);
  });

  it("carries its name, which String(error) prints before the message", () => {
    const error = new HopwalkConfigError(ConfigErrorCode.INVALID_OPTION, "an example");
    expect(String(error)).toBe("HopwalkConfigError: hopwalk: an example");
  });
});
