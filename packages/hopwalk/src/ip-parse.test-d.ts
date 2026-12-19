import { assertType, expectTypeOf, test } from "vitest";
import { parseIp } from "./index.js";

test("parseIp gives a plain string, compared as text, or undefined", () => {
  expectTypeOf<ReturnType<typeof parseIp>>().toEqualTypeOf<string | undefined>();
  assertType<boolean>(parseIp("203.0.113.7") === "203.0.113.7");
});
