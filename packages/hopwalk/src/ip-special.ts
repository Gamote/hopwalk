import type { IpBytes } from "./ip-parse.js";
import { type Cidr, cidrContains, cidrOrThrow, type IpRanges, specialSet } from "./ip-ranges.js";

/** The special ranges of the library's address table, one named set each. */
export interface SpecialRanges {
  readonly classE: IpRanges;
  readonly privateIpv4: IpRanges;
  readonly loopback: IpRanges;
  readonly linkLocal: IpRanges;
  readonly sharedAddressSpace: IpRanges;
  readonly uniqueLocal: IpRanges;
  readonly sixToFour: IpRanges;
  readonly teredo: IpRanges;
  readonly multicast: IpRanges;
  readonly thisNetwork: IpRanges;
  readonly broadcast: IpRanges;
  readonly documentation: IpRanges;
}

/** Where an address falls in the library's table of special ranges. */
export const IpCategory = {
  GLOBAL: "GLOBAL",
  DOCUMENTATION: "DOCUMENTATION",
  PRIVATE_IPV4: "PRIVATE_IPV4",
  LOOPBACK: "LOOPBACK",
  LINK_LOCAL: "LINK_LOCAL",
  SHARED_ADDRESS_SPACE: "SHARED_ADDRESS_SPACE",
  BENCHMARKING: "BENCHMARKING",
  PROTOCOL_ASSIGNMENTS: "PROTOCOL_ASSIGNMENTS",
  UNIQUE_LOCAL: "UNIQUE_LOCAL",
  SIX_TO_FOUR: "SIX_TO_FOUR",
  TEREDO: "TEREDO",
  NAT64: "NAT64",
  IPV4_COMPATIBLE: "IPV4_COMPATIBLE",
  MULTICAST: "MULTICAST",
  THIS_NETWORK: "THIS_NETWORK",
  BROADCAST: "BROADCAST",
  CLASS_E: "CLASS_E",
  OTHER: "OTHER",
} as const;
export type IpCategory = (typeof IpCategory)[keyof typeof IpCategory];

/** Who an address came from, which decides which special ranges it may be in. */
export const AddressSource = {
  /** A proxy's report. */
  PROXY: "PROXY",
  /** The report of a proxy declared `edge` without `allowPrivate`. */
  EDGE: "EDGE",
} as const;
export type AddressSource = (typeof AddressSource)[keyof typeof AddressSource];

// Checked in order: the first range an address is in decides its category. Ranges inside 2000::/3
// that have their own rule (documentation, benchmarking, 6to4, Teredo) come before it.
const TABLE: readonly (readonly [IpCategory, readonly string[]])[] = [
  [IpCategory.THIS_NETWORK, ["0.0.0.0/8"]],
  [IpCategory.BROADCAST, ["255.255.255.255/32"]],
  [IpCategory.CLASS_E, ["240.0.0.0/4"]],
  [IpCategory.MULTICAST, ["224.0.0.0/4", "ff00::/8"]],
  [IpCategory.LOOPBACK, ["127.0.0.0/8", "::1/128"]],
  [IpCategory.PRIVATE_IPV4, ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"]],
  [IpCategory.LINK_LOCAL, ["169.254.0.0/16", "fe80::/10"]],
  [IpCategory.SHARED_ADDRESS_SPACE, ["100.64.0.0/10"]],
  [IpCategory.BENCHMARKING, ["198.18.0.0/15", "2001:2::/48"]],
  [IpCategory.PROTOCOL_ASSIGNMENTS, ["192.0.0.0/24"]],
  [
    IpCategory.DOCUMENTATION,
    ["192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24", "2001:db8::/32", "3fff::/20"],
  ],
  [IpCategory.UNIQUE_LOCAL, ["fc00::/7"]],
  [IpCategory.NAT64, ["64:ff9b::/96", "64:ff9b:1::/48"]],
  [IpCategory.IPV4_COMPATIBLE, ["::/96"]],
  [IpCategory.SIX_TO_FOUR, ["2002::/16"]],
  [IpCategory.TEREDO, ["2001::/32"]],
  [IpCategory.GLOBAL, ["2000::/3"]],
];

const COMPILED: readonly (readonly [IpCategory, readonly Cidr[]])[] = TABLE.map(
  ([category, texts]) => [category, texts.map(cidrOrThrow)],
);

/** What a machine inside a network can have, and a visitor from the internet can't. */
export const PRIVATE_CATEGORIES: readonly IpCategory[] = [
  IpCategory.PRIVATE_IPV4,
  IpCategory.LOOPBACK,
  IpCategory.LINK_LOCAL,
  IpCategory.SHARED_ADDRESS_SPACE,
  IpCategory.UNIQUE_LOCAL,
  IpCategory.BENCHMARKING,
  IpCategory.PROTOCOL_ASSIGNMENTS,
];

/** The ranges of these categories. */
export const PRIVATE_RANGES: readonly Cidr[] = COMPILED.flatMap(([category, cidrs]) =>
  PRIVATE_CATEGORIES.includes(category) ? cidrs : [],
);

const ALLOWED: Record<AddressSource, readonly IpCategory[]> = {
  [AddressSource.PROXY]: [
    IpCategory.GLOBAL,
    IpCategory.DOCUMENTATION,
    ...PRIVATE_CATEGORIES,
    IpCategory.SIX_TO_FOUR,
    IpCategory.TEREDO,
  ],
  [AddressSource.EDGE]: [
    IpCategory.GLOBAL,
    IpCategory.DOCUMENTATION,
    IpCategory.SIX_TO_FOUR,
    IpCategory.TEREDO,
  ],
};

/** The category of an address. Every IPv4 address outside the special ranges is global unicast. */
export function ipCategory(ip: IpBytes): IpCategory {
  for (const [category, cidrs] of COMPILED) {
    if (cidrs.some((cidr) => cidrContains(cidr, ip))) return category;
  }
  return ip.version === 4 ? IpCategory.GLOBAL : IpCategory.OTHER;
}

/** The IPv4 address that a 6to4 or a Teredo address is made from; undefined for any other. */
function ipv4Inside(ip: IpBytes, category: IpCategory): IpBytes | undefined {
  if (category === IpCategory.SIX_TO_FOUR) {
    // The IPv4 address of the network comes after the first two bytes.
    return { version: 4, bytes: ip.bytes.slice(2, 6) };
  }
  if (category === IpCategory.TEREDO) {
    // The visitor's IPv4 address is at the end, with every bit inverted.
    return { version: 4, bytes: ip.bytes.slice(12).map((byte) => byte ^ 0xff) };
  }
  return undefined;
}

/** Whether an address may be accepted from this source. */
export function allowedFrom(ip: IpBytes, source: AddressSource): boolean {
  const category = ipCategory(ip);
  if (!ALLOWED[source].includes(category)) return false;
  if (source !== AddressSource.EDGE) return true;
  const inside = ipv4Inside(ip, category);
  return inside === undefined || allowedFrom(inside, source);
}

function categoryRanges(category: IpCategory): readonly string[] {
  const row = TABLE.find(([name]) => name === category);
  if (row === undefined) throw new Error(`hopwalk: no special range named ${category}`);
  return row[1];
}

/**
 * The special ranges of the library's address table as named sets: to trust a proxy on the same host,
 * `ipRanges(specialRanges.loopback, { exclusive: "only nginx on this host listens" })`, or to recognise
 * an address in a read or a view with `has` (Cloudflare's pseudo IPv4 is in `classE`). Used to trust a
 * proxy or in a union, a set is checked for `RANGE_TOO_WIDE` like any other.
 */
export const specialRanges: SpecialRanges = Object.freeze({
  classE: specialSet(categoryRanges(IpCategory.CLASS_E)),
  privateIpv4: specialSet(categoryRanges(IpCategory.PRIVATE_IPV4)),
  loopback: specialSet(categoryRanges(IpCategory.LOOPBACK)),
  linkLocal: specialSet(categoryRanges(IpCategory.LINK_LOCAL)),
  sharedAddressSpace: specialSet(categoryRanges(IpCategory.SHARED_ADDRESS_SPACE)),
  uniqueLocal: specialSet(categoryRanges(IpCategory.UNIQUE_LOCAL)),
  sixToFour: specialSet(categoryRanges(IpCategory.SIX_TO_FOUR)),
  teredo: specialSet(categoryRanges(IpCategory.TEREDO)),
  multicast: specialSet(categoryRanges(IpCategory.MULTICAST)),
  thisNetwork: specialSet(categoryRanges(IpCategory.THIS_NETWORK)),
  broadcast: specialSet(categoryRanges(IpCategory.BROADCAST)),
  documentation: specialSet(categoryRanges(IpCategory.DOCUMENTATION)),
});
