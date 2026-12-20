import { ipRanges } from "hopwalk";
import { expect, it } from "vitest";
import { cloudflareRanges, cloudflareRangesAsOf } from "./index.js";

it("is dated and holds Cloudflare's edges and its Worker address", () => {
  const set = ipRanges(cloudflareRanges);
  expect(cloudflareRangesAsOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(set.exclusive).toBeUndefined();
  for (const address of [
    "172.68.4.9",
    "2a06:98c0:3600::103",
    "2606:4700::6810:84e5",
    "104.16.0.1",
  ]) {
    expect(set.has(address)).toBe(true);
  }
  expect(set.has("203.0.113.7")).toBe(false);
  expect(cloudflareRanges).toHaveLength(22);
});
