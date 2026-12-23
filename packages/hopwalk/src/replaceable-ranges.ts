import { HopwalkConfigError } from "./config-error.js";
import { parseAddress } from "./ip-parse.js";
import {
  type Cidr,
  cidrSize,
  cidrText,
  cidrWithin,
  type IpRanges,
  ipRanges,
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
  const ranges = countKept(withoutNested(old), withoutNested(next));
  const parts = [
    ["IPv4 addresses", ranges.filter(({ version }) => version === 4)],
    ["IPv6 addresses", ranges.filter(({ version }) => version === 6)],
    // A few large ranges can hold most of the addresses, so a list with only those passes the first two.
    ["ranges", ranges.map(({ all, kept }) => ({ all: 1n, kept: kept === all ? 1n : 0n }))],
  ] as const;
  for (const [what, counts] of parts) {
    const percent = percentKept(counts);
    if (percent < LEAST_KEPT)
      return `hopwalk: the new list covers only ${percent}% of the ${what} of the old one, and less than ${LEAST_KEPT}% looks like a part of a list or a different one`;
  }
  return undefined;
}

function isPartlyPrivate(cidr: Cidr): boolean {
  return PRIVATE_RANGES.some((range) => cidrWithin(cidr, range) || cidrWithin(range, cidr));
}

interface Kept {
  readonly all: bigint;
  readonly kept: bigint;
}

/** Rounded down. */
function percentKept(counts: readonly Kept[]): bigint {
  let all = 0n;
  let kept = 0n;
  for (const count of counts) {
    all += count.all;
    kept += count.kept;
  }
  return all === 0n ? 100n : (kept * 100n) / all;
}

/**
 * How many addresses each old range has, and how many of them the new list covers, however it cuts them.
 * Both lists come from `withoutNested`, so one pass through the two is enough.
 */
function countKept(
  old: readonly Cidr[],
  next: readonly Cidr[],
): readonly (Kept & Pick<Cidr, "version">)[] {
  let at = 0;
  return old.map((range) => {
    const { version } = range;
    const all = cidrSize(range);
    let kept = 0n;
    for (let part = next[at]; part !== undefined; part = next[at]) {
      // It may cover the next old range too, so it stays.
      if (cidrWithin(range, part)) return { version, all, kept: all };
      if (cidrWithin(part, range)) kept += cidrSize(part);
      else if (byAddress(part, range) > 0) break;
      at += 1;
    }
    return { version, all, kept };
  });
}

/** The ranges by address, without those inside another one, so that no address and no range counts twice. */
function withoutNested(cidrs: readonly Cidr[]): readonly Cidr[] {
  const widest: Cidr[] = [];
  // In this order, everything inside a range comes right after it.
  for (const cidr of [...cidrs].sort(byAddress)) {
    const last = widest.at(-1);
    if (last === undefined || !cidrWithin(cidr, last)) widest.push(cidr);
  }
  return widest;
}

/** Orders by version and address, and a wider range before a narrower one at the same address. */
function byAddress(a: Cidr, b: Cidr): number {
  if (a.version !== b.version) return a.version - b.version;
  const differs = a.bytes.findIndex((byte, i) => byte !== b.bytes[i]);
  return differs < 0 ? a.prefix - b.prefix : (a.bytes[differs] ?? 0) - (b.bytes[differs] ?? 0);
}
