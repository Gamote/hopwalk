import { describe, expect, it } from "vitest";
import { ConfigErrorCode, HopwalkConfigError } from "./index.js";

describe("HopwalkConfigError", () => {
  it.each([
    ["an example", "hopwalk: an example"],
    ["hopwalk: an example", "hopwalk: an example"],
  ])("gives %j the prefix hopwalk: once, and the link to its code", (message, expected) => {
    expect(new HopwalkConfigError(ConfigErrorCode.INVALID_OPTION, message).message).toBe(
      `${expected}. See https://github.com/Gamote/hopwalk/blob/main/docs/reference/codes.md#invalid_option`,
    );
  });

  it("carries its name, which String(error) prints before the message", () => {
    const error = new HopwalkConfigError(ConfigErrorCode.INVALID_OPTION, "an example");
    expect(String(error)).toMatch(/^HopwalkConfigError: hopwalk: an example\. See https:/);
  });
});
