import { test } from "vitest";
import { StopReason } from "./index.js";

test("a stop reason is one of its values", () => {
  // @ts-expect-error a misspelt stop reason
  StopReason.NotTrustd;
});
