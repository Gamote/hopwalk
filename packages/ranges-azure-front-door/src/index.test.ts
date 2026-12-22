import { ipRanges } from "hopwalk";
import { expect, it } from "vitest";
import { azureFrontDoorRanges, azureFrontDoorRangesAsOf } from "./index.js";

it("is dated and holds the addresses Front Door connects from, not those visitors connect to", () => {
  const set = ipRanges(azureFrontDoorRanges);
  expect(azureFrontDoorRangesAsOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(set.exclusive).toBeUndefined();
  for (const address of ["147.243.0.9", "4.153.250.3", "2a01:111:2050::1"]) {
    expect(set.has(address)).toBe(true);
  }
  for (const address of ["4.145.22.161", "203.0.113.7"]) {
    expect(set.has(address)).toBe(false);
  }
  expect(azureFrontDoorRanges).toHaveLength(249);
});
