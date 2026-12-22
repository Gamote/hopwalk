import { describe, expect, it } from "vitest";
import { parseAddress, parseIp } from "./ip-parse.js";
import { AddressSource, allowedFrom, IpCategory, ipCategory, specialRanges } from "./ip-special.js";

function bytes(text: string) {
  const parsed = parseAddress(text);
  if (parsed === undefined) throw new Error(`not an address: ${text}`);
  return parsed;
}

function allowed(text: string) {
  const ip = bytes(text);
  return {
    proxy: allowedFrom(ip, AddressSource.PROXY),
    edge: allowedFrom(ip, AddressSource.EDGE),
  };
}

const everywhere = { proxy: true, edge: true };
const privateRow = { proxy: true, edge: false };
const nowhere = { proxy: false, edge: false };

describe("what a value may be, by where it came from", () => {
  it.each([
    ["8.8.8.8", IpCategory.GLOBAL],
    ["2606:4700::1", IpCategory.GLOBAL],
    ["203.0.113.7", IpCategory.DOCUMENTATION],
    ["198.51.100.1", IpCategory.DOCUMENTATION],
    ["192.0.2.1", IpCategory.DOCUMENTATION],
    ["2001:db8::1", IpCategory.DOCUMENTATION],
    ["3fff::1", IpCategory.DOCUMENTATION],
  ])("allows global unicast and documentation ranges everywhere: %s", (text, category) => {
    expect(ipCategory(bytes(text))).toBe(category);
    expect(allowed(text)).toEqual(everywhere);
  });

  it.each([
    ["10.0.0.1", IpCategory.PRIVATE_IPV4],
    ["172.16.0.1", IpCategory.PRIVATE_IPV4],
    ["192.168.1.1", IpCategory.PRIVATE_IPV4],
    ["127.0.0.1", IpCategory.LOOPBACK],
    ["169.254.1.1", IpCategory.LINK_LOCAL],
    ["100.64.0.1", IpCategory.SHARED_ADDRESS_SPACE],
    ["fd00::1", IpCategory.UNIQUE_LOCAL],
    ["::1", IpCategory.LOOPBACK],
    ["fe80::1", IpCategory.LINK_LOCAL],
    ["198.19.255.255", IpCategory.BENCHMARKING],
    ["2001:2::1", IpCategory.BENCHMARKING],
    ["192.0.0.1", IpCategory.PROTOCOL_ASSIGNMENTS],
    ["2002:7f00:1::", IpCategory.SIX_TO_FOUR],
    ["2002:a0a:321::1", IpCategory.SIX_TO_FOUR],
    ["2002:a9fe:a9fe::1", IpCategory.SIX_TO_FOUR],
    ["2002:e000:1::1", IpCategory.SIX_TO_FOUR],
    ["2001:0:4136:e378:8000:63bf:80ff:fffe", IpCategory.TEREDO],
    ["2001:0:4136:e378:8000:63bf:f5f5:fcde", IpCategory.TEREDO],
    ["2001:0:4136:e378:8000:63bf:5601:5601", IpCategory.TEREDO],
    ["2001:0:4136:e378:8000:63bf:1fff:fffe", IpCategory.TEREDO],
  ])(
    "allows private, loopback, link-local and other addresses no visitor has, or 6to4 or Teredo made from one, from a proxy, never from an edge: %s",
    (text, category) => {
      expect(ipCategory(bytes(text))).toBe(category);
      expect(allowed(text)).toEqual(privateRow);
    },
  );

  it.each([
    ["2002:cb00:7107::1", IpCategory.SIX_TO_FOUR],
    ["2001:0:4136:e378:8000:63bf:3fff:fdd2", IpCategory.TEREDO],
  ])("allows 6to4 and Teredo as observed: %s", (text, category) => {
    expect(ipCategory(bytes(text))).toBe(category);
    expect(allowed(text)).toEqual(everywhere);
  });

  it.each([
    ["64:ff9b::cb00:7107", IpCategory.NAT64],
    ["64:ff9b:1::1", IpCategory.NAT64],
    ["::102:304", IpCategory.IPV4_COMPATIBLE],
    ["224.0.0.1", IpCategory.MULTICAST],
    ["ff02::1", IpCategory.MULTICAST],
    ["0.1.2.3", IpCategory.THIS_NETWORK],
    ["255.255.255.255", IpCategory.BROADCAST],
    ["240.0.0.1", IpCategory.CLASS_E],
    ["100::1", IpCategory.OTHER],
    ["fec0::1", IpCategory.OTHER],
  ])(
    "refuses NAT64, IPv4-compatible, multicast, 0.0.0.0/8, broadcast, Class E and anything else: %s",
    (text, category) => {
      expect(ipCategory(bytes(text))).toBe(category);
      expect(allowed(text)).toEqual(nowhere);
    },
  );
});

describe("specialRanges", () => {
  function ip(text: string): string {
    const parsed = parseIp(text);
    if (parsed === undefined) throw new Error(text);
    return parsed;
  }

  it("holds the named sets an app may need, and no more", () => {
    expect(Object.keys(specialRanges).sort()).toEqual(
      [
        "broadcast",
        "classE",
        "documentation",
        "linkLocal",
        "loopback",
        "multicast",
        "privateIpv4",
        "sharedAddressSpace",
        "sixToFour",
        "teredo",
        "thisNetwork",
        "uniqueLocal",
      ].sort(),
    );
  });

  it.each([
    ["classE", "240.0.0.1"],
    ["privateIpv4", "172.31.255.255"],
    ["loopback", "::1"],
    ["linkLocal", "fe80::1"],
    ["sharedAddressSpace", "100.127.255.255"],
    ["uniqueLocal", "fc00::1"],
    ["sixToFour", "2002::1"],
    ["teredo", "2001::1"],
    ["multicast", "ff02::1"],
    ["thisNetwork", "0.0.0.1"],
    ["broadcast", "255.255.255.255"],
    ["documentation", "2001:db8::1"],
  ] as const)("%s holds %s", (name, text) => {
    expect(specialRanges[name].has(ip(text))).toBe(true);
    expect(specialRanges[name].has(ip("8.8.8.8"))).toBe(false);
  });
});
