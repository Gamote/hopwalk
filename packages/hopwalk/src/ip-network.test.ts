import { describe, expect, it } from "vitest";
import { ipNetwork, ipRanges, type NetworkSizes } from "./index.js";

const DOCS = "https://github.com/Gamote/hopwalk/blob/main/docs";

describe("ipNetwork", () => {
  it.each<[string, NetworkSizes, string | undefined]>([
    ["203.0.113.7", { ipv4: 24, ipv6: 48 }, "203.0.113.0/24"],
    ["203.0.113.7", { ipv4: 30, ipv6: 48 }, "203.0.113.4/30"],
    ["203.0.113.7", { ipv4: 1, ipv6: 48 }, "128.0.0.0/1"],
    ["203.0.113.7", { ipv4: 32, ipv6: 48 }, "203.0.113.7"],
    ["2001:db8:1:2:3:4:5:6", { ipv4: 24, ipv6: 64 }, "2001:db8:1:2::/64"],
    ["2001:db8:1:2ff:3:4:5:6", { ipv4: 24, ipv6: 60 }, "2001:db8:1:2f0::/60"],
    ["2001:DB8:1:2:3:4:5:6", { ipv4: 24, ipv6: 128 }, "2001:db8:1:2:3:4:5:6"],
    [" ::ffff:203.0.113.7", { ipv4: 24, ipv6: 48 }, "203.0.113.0/24"],
    ["64:ff9b::203.0.113.7", { ipv4: 24, ipv6: 48 }, "203.0.113.0/24"],
    ["64:ff9b:1::203.0.113.7", { ipv4: 24, ipv6: 48 }, "64:ff9b:1::/48"],
    ["203.0.113.7:4711", { ipv4: 24, ipv6: 48 }, undefined],
    ["unknown", { ipv4: 24, ipv6: 48 }, undefined],
  ])("gives for %s with %o: %s", (ip, sizes, network) => {
    expect(ipNetwork(ip, sizes)).toBe(network);
  });

  it("gives nothing for no address, as in the log of a request without one", () => {
    expect(ipNetwork(undefined, { ipv4: 24, ipv6: 48 })).toBeUndefined();
  });

  it.each([
    ["198.51.100.219", 32],
    ["2001:db8:a5c3:96e1:7b4d:f00f:1:ffff", 128],
  ])(
    "gives for %s and each size the one network of that size which has the address",
    (ip, length) => {
      for (let size = 17; size <= length; size++) {
        const network = ipNetwork(ip, { ipv4: Math.min(size, 32), ipv6: size }) ?? "";
        expect(network).toMatch(size === length ? /^[^/]+$/ : new RegExp(`/${size}$`));
        // A range that doesn't begin at its first address is refused.
        expect(ipRanges([network]).has(ip)).toBe(true);
      }
    },
  );

  it.each<[string, unknown, string]>([
    [
      "0 bits",
      { ipv4: 0, ipv6: 48 },
      "ipv4 is the size of a network in bits, a whole number from 1 to 32",
    ],
    [
      "33 bits of IPv4",
      { ipv4: 33, ipv6: 48 },
      "ipv4 is the size of a network in bits, a whole number from 1 to 32",
    ],
    [
      "129 bits of IPv6",
      { ipv4: 24, ipv6: 129 },
      "ipv6 is the size of a network in bits, a whole number from 1 to 128",
    ],
    [
      "half a bit",
      { ipv4: 24, ipv6: 47.5 },
      "ipv6 is the size of a network in bits, a whole number from 1 to 128",
    ],
    [
      "a text",
      { ipv4: "24", ipv6: 48 },
      "ipv4 is the size of a network in bits, a whole number from 1 to 32",
    ],
    [
      "one size left out",
      { ipv4: 24 },
      "ipv6 is the size of a network in bits, a whole number from 1 to 128",
    ],
    ["no sizes", undefined, "ipv4 is the size of a network in bits, a whole number from 1 to 32"],
  ])("refuses %s, whatever the address", (_, sizes, problem) => {
    for (const ip of ["203.0.113.7", "2001:db8::7", undefined])
      expect(() => ipNetwork(ip, sizes as NetworkSizes)).toThrow(
        expect.objectContaining({
          name: "HopwalkConfigError",
          code: "INVALID_OPTION",
          message: `hopwalk: ${problem}. See ${DOCS}/reference/codes.md#invalid_option`,
        }),
      );
  });
});
