import { assertType, test } from "vitest";
import { parseIp, specialRanges } from "./index.js";

test("specialRanges holds its named sets and no mapped range", () => {
  const parsed = parseIp("203.0.113.7");
  assertType<boolean>(parsed !== undefined && specialRanges.classE.has(parsed));
  // @ts-expect-error specialRanges has no mapped range
  specialRanges.ipv4Mapped;
});
