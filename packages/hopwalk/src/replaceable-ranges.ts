import { HopwalkConfigError } from "./config-error.js";
import { parseAddress } from "./ip-parse.js";
import {
  type Cidr,
  cidrSize,
  cidrText,
  cidrWithin,
  type IpRanges,
  ipRanges,
  isCovered,
  RANGES_DATA,
  readRangesData,
  setContains,
} from "./ip-ranges.js";
import { PRIVATE_RANGES } from "./ip-special.js";

/** What `replace` did with a new list. */
export type RangesReplacement =
  | {
      readonly replaced: true;
      readonly added: readonly string[];
      readonly removed: readonly string[];
    }
  | {
      readonly replaced: false;
      /** Why the new list was refused, for your log. */
      readonly message: string;
    };

/** A set of address ranges whose list the app can replace while it runs. */
export interface ReplaceableRanges extends IpRanges {
  /**
   * Puts a new list in place of the old one, from the next request on. It has to be the whole list. The old
   * one stays when the new one is broken, or when it looks like the wrong one: when it covers less than three
   * quarters of the old IPv4 addresses, IPv6 addresses or ranges, or adds private ones. An old range counts
   * as covered when the new list has all of it, however the list cuts it. Never throws.
   */
  replace(ranges: readonly string[]): RangesReplacement;
}

const UNREADABLE = "hopwalk: the new list can't be read, because reading it throws";

/** The least part of the old addresses, and of the old ranges, in percent, that a new list has to cover. */
const LEAST_KEPT = 75n;

/**
 * Makes a set for a list that a vendor publishes and changes, such as `cloudflareRanges`, which the app can
 * replace with `.replace(newList)` when it has downloaded a newer one. The set is always shared, so it makes
 * an address `WEAK`. It can't be part of another set. Throws `HopwalkConfigError` for a list that `ipRanges`
 * refuses too.
 */
export function replaceableRanges(ranges: readonly string[]): ReplaceableRanges {
  let current = readRangesData(ipRanges(ranges));
  const set = Object.freeze({
    has(ip: string): boolean {
      const address = parseAddress(ip);
      return address !== undefined && setContains(set, address);
    },
    exclusive: undefined,
    get [RANGES_DATA]() {
      return current;
    },
    replace(next: readonly string[]): RangesReplacement {
      let data: typeof current;
      try {
        data = readRangesData(ipRanges(next));
      } catch (error) {
        const isOurs = error instanceof HopwalkConfigError;
        return { replaced: false, message: isOurs ? error.message : UNREADABLE };
      }
      const message = whyRefused(current.cidrs, data.cidrs);
      if (message !== undefined) return { replaced: false, message };
      const before = new Set(current.cidrs.map(cidrText));
      const after = new Set(data.cidrs.map(cidrText));
      current = data;
      return {
        replaced: true,
        added: [...after].filter((range) => !before.has(range)),
        removed: [...before].filter((range) => !after.has(range)),
      };
    },
  }) as unknown as ReplaceableRanges;
  return set;
}

function whyRefused(old: readonly Cidr[], next: readonly Cidr[]): string | undefined {
  const added = old.some(isPartlyPrivate) ? undefined : next.find(isPartlyPrivate);
  if (added !== undefined)
    return `hopwalk: the new list adds ${cidrText(added)}, which has private or local addresses, and the old one has none`;
  const [before, after] = [withoutNested(old), withoutNested(next)];
  const kept = [
    ["IPv4 addresses", percentOfAddresses(before, after, 4)],
    ["IPv6 addresses", percentOfAddresses(before, after, 6)],
    // A few large ranges can hold most of the addresses, so a list with only those passes the first two.
    ["ranges", percentOfRanges(before, after)],
  ] as const;
  for (const [what, percent] of kept)
    if (percent < LEAST_KEPT)
      return `hopwalk: the new list covers only ${percent}% of the ${what} of the old one, and less than ${LEAST_KEPT}% looks like a part of a list or a different one`;
  return undefined;
}

function isPartlyPrivate(cidr: Cidr): boolean {
  return PRIVATE_RANGES.some((range) => cidrWithin(cidr, range) || cidrWithin(range, cidr));
}

/** How much of the old addresses the new list covers, rounded down, however each is cut into ranges. */
function percentOfAddresses(old: readonly Cidr[], next: readonly Cidr[], version: 4 | 6): bigint {
  let total = 0n;
  let kept = 0n;
  for (const range of old) {
    if (range.version !== version) continue;
    total += cidrSize(range);
    for (const other of next) {
      if (cidrWithin(range, other)) kept += cidrSize(range);
      else if (cidrWithin(other, range)) kept += cidrSize(other);
    }
  }
  return total === 0n ? 100n : (kept * 100n) / total;
}

/** How many of the old ranges the new list covers completely, rounded down. */
function percentOfRanges(old: readonly Cidr[], next: readonly Cidr[]): bigint {
  const covered = old.filter((range) => isCovered(range, next));
  return (BigInt(covered.length) * 100n) / BigInt(old.length);
}

/** The ranges without those inside another one, so that no address and no range counts twice. */
function withoutNested(cidrs: readonly Cidr[]): readonly Cidr[] {
  const widest: Cidr[] = [];
  for (const cidr of [...cidrs].sort((a, b) => a.prefix - b.prefix))
    if (!widest.some((wider) => cidrWithin(cidr, wider))) widest.push(cidr);
  return widest;
}
