import { ipRanges } from "hopwalk";
import { expect, it } from "vitest";
import { fastlyRanges, fastlyRangesAsOf } from "./index.js";

it("is dated and holds Fastly's addresses", () => {
  const set = ipRanges(fastlyRanges);
  expect(fastlyRangesAsOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(set.exclusive).toBeUndefined();
  for (const address of ["151.101.1.1", "199.232.0.9", "2a04:4e42::1"]) {
    expect(set.has(address)).toBe(true);
  }
  expect(set.has("203.0.113.7")).toBe(false);
  expect(fastlyRanges).toHaveLength(24);
});
