import { assertType, test } from "vitest";
import { cloudflareRangesAsOf } from "./index.js";

test("the list says the date it was read", () => {
  assertType<string>(cloudflareRangesAsOf);
});
