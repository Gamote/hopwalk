import { expectTypeOf, test } from "vitest";
import type { AnomalyClass, AnomalyCode } from "./index.js";

test("the anomaly classes and codes are their own values", () => {
  expectTypeOf<(typeof AnomalyClass)["SUSPICIOUS"]>().toEqualTypeOf<"SUSPICIOUS">();
  expectTypeOf<(typeof AnomalyCode)["INTERNAL_ERROR"]>().toEqualTypeOf<"INTERNAL_ERROR">();
});
