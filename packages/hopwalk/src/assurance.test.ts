import { expect, it } from "vitest";
import { Assurance, weakest } from "./assurance.js";

it("calls a path strong only when both parts are, so a missing one makes it weak", () => {
  expect(weakest(Assurance.STRONG, Assurance.STRONG)).toBe("STRONG");
  expect(weakest(Assurance.STRONG, Assurance.WEAK)).toBe("WEAK");
  expect(weakest(Assurance.STRONG, undefined as never)).toBe("WEAK");
  expect(weakest(undefined as never, undefined as never)).toBe("WEAK");
});
