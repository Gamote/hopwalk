import { ipRanges } from "hopwalk";
import { expect, it } from "vitest";
import { awsCloudfrontRanges, awsCloudfrontRangesAsOf } from "./index.js";

it("is dated and holds the addresses CloudFront connects from, not those visitors connect to", () => {
  const set = ipRanges(awsCloudfrontRanges);
  expect(awsCloudfrontRangesAsOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(set.exclusive).toBeUndefined();
  for (const address of ["130.176.88.1", "54.239.134.9", "2600:9000:1000::1"]) {
    expect(set.has(address)).toBe(true);
  }
  for (const address of ["205.251.249.1", "203.0.113.7"]) {
    expect(set.has(address)).toBe(false);
  }
  expect(awsCloudfrontRanges).toHaveLength(89);
});
