import { assertType, test } from "vitest";
import { type IpRanges, ipRanges, parseIp, specialRanges } from "./index.js";

declare const someString: string;
const ranges = ipRanges(["10.0.0.0/8"]);
const otherRanges = ipRanges(["192.168.0.0/16"]);

test("IpRanges.has takes any string and parses it", () => {
  const parsed = parseIp("203.0.113.7");
  if (parsed !== undefined) ranges.has(parsed);
  ranges.has(someString);
  // @ts-expect-error parseIp may give undefined
  ranges.has(parseIp("203.0.113.7"));
});

test("a set is made by ipRanges only, from lists, sets and a reason", () => {
  assertType<IpRanges>(ipRanges([ranges, otherRanges, "198.51.100.0/24"]));
  assertType<IpRanges>(
    ipRanges(specialRanges.loopback, { exclusive: "only nginx on this host listens" }),
  );
  // @ts-expect-error a hand-made IpRanges
  assertType<IpRanges>({ has: () => true, exclusive: "x" });
  // @ts-expect-error an empty reason
  ipRanges(["10.0.0.0/8"], { exclusive: "" });
});
