import { assertType, expectTypeOf, test } from "vitest";
import type { Assurance } from "./index.js";

test("an assurance is one of its two values", () => {
  expectTypeOf<Assurance>().toEqualTypeOf<"STRONG" | "WEAK">();
  // @ts-expect-error not an assurance
  assertType<Assurance>("vouched");
});
