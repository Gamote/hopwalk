import { ConfigErrorCode, HopwalkConfigError } from "./config-error.js";
import {
  formatAddress,
  type IpBytes,
  isMapped,
  parseAddress,
  trimSpacesAndTabs,
} from "./ip-parse.js";
import type { NonEmptyReason } from "./literal-checks.js";

/** Exists only for the compiler, so that an `IpRanges` comes from `ipRanges` alone. */
declare const IP_RANGES_BRAND: unique symbol;

/** A set of address ranges, every range parsed when the set was made. */
export interface IpRanges {
  /** Whether the text is an address in one of the ranges; false for text that is not an address. */
  has(ip: string): boolean;
  /** The reason given with `exclusive`, printed by `describeSettings()`; undefined for a shared set. */
  readonly exclusive: string | undefined;
  readonly [IP_RANGES_BRAND]: true;
}

/** One range: the network's bytes and its prefix length. */
export interface Cidr {
  readonly version: 4 | 6;
  readonly bytes: Uint8Array;
  readonly prefix: number;
}

/** What an `IpRanges` holds behind its public face. */
interface RangesData {
  readonly cidrs: readonly Cidr[];
  readonly exclusive: string | undefined;
  /**
   * Whether the set holds more global addresses than `RANGE_TOO_WIDE` allows. Only a special set
   * can, since `ipRanges` refuses one; it may be used in `has` but never to trust or bound.
   */
  readonly tooWide: boolean;
}

export const RANGES_DATA = Symbol("hopwalk.ranges");

const DECIMAL = /^(?:0|[1-9][0-9]{0,2})$/;
/** A character that is neither whitespace nor a control or format character. */
const VISIBLE = /[^\s\p{C}]/u;

/** Space that `RANGE_TOO_WIDE` does not count, and that an exclusive set may hold. */
const PRIVATE_SPACE: readonly Cidr[] = [
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "127.0.0.0/8",
  "fc00::/7",
  "::1/128",
].map(cidrOrThrow);
const UNCOUNTED_SPACE: readonly Cidr[] = [
  ...PRIVATE_SPACE,
  ...["169.254.0.0/16", "fe80::/10"].map(cidrOrThrow),
];
const IPV4_LIMIT = 2n ** 24n;
const IPV6_LIMIT = 2n ** 112n;

/**
 * Makes a range set. Items are range strings (`10.0.0.0/8`, a bare address) or other sets, whose union
 * it is; one set alone re-declares it. Empty items are dropped. A set is shared, a filter and not proof,
 * unless made with `exclusive: "reason"`, which only private, loopback and unique local ranges may take.
 * Throws `HopwalkConfigError`: `INVALID_RANGE`, `EMPTY_RANGES`, `RANGE_TOO_WIDE` (more public addresses
 * than a `/8` of IPv4 or a `/16` of IPv6), `EXCLUSIVE_NOT_PRIVATE`, `INVALID_REASON`.
 */
export function ipRanges<const W extends string = never>(
  items: readonly (string | IpRanges)[] | IpRanges,
  options?: { readonly exclusive?: NonEmptyReason<W> | undefined },
): IpRanges {
  const exclusive = optionalReason(options?.exclusive, "exclusive");
  const list: readonly unknown[] = Array.isArray(items) ? items : [items];
  const cidrs: Cidr[] = [];
  for (const item of list) {
    if (isIpRanges(item)) {
      if ("replace" in item)
        throw new HopwalkConfigError(
          ConfigErrorCode.INVALID_RANGE,
          "ipRanges can't take a set from replaceableRanges, because it would keep the first list for good; use that set alone, and put every range into its list",
        );
      cidrs.push(...readRangesData(item).cidrs);
      continue;
    }
    if (typeof item !== "string") {
      throw new HopwalkConfigError(
        ConfigErrorCode.INVALID_RANGE,
        "a range list holds range strings and IpRanges only",
      );
    }
    const text = trimSpacesAndTabs(item);
    if (text === "") continue;
    cidrs.push(rangeOrThrow(text));
  }
  if (cidrs.length === 0)
    throw new HopwalkConfigError(ConfigErrorCode.EMPTY_RANGES, "the range list is empty");
  if (exceedsWidth(cidrs)) throw tooWide(cidrs);
  if (exclusive !== undefined) {
    const shared = cidrs.find((cidr) => !PRIVATE_SPACE.some((space) => cidrWithin(cidr, space)));
    if (shared !== undefined) {
      throw new HopwalkConfigError(
        ConfigErrorCode.EXCLUSIVE_NOT_PRIVATE,
        `${cidrText(shared)} is not private, loopback or unique local space, so others can hold it: a set with it cannot be exclusive`,
      );
    }
  }
  return makeRanges({ cidrs, exclusive, tooWide: false });
}

/** Makes a set without the width check: only for the library's own special sets. */
export function specialSet(texts: readonly string[]): IpRanges {
  const cidrs = texts.map(cidrOrThrow);
  return makeRanges({ cidrs, exclusive: undefined, tooWide: exceedsWidth(cidrs) });
}

export function isIpRanges(value: unknown): value is IpRanges {
  return typeof value === "object" && value !== null && RANGES_DATA in value;
}

export function readRangesData(set: IpRanges): RangesData {
  return (set as unknown as { [RANGES_DATA]: RangesData })[RANGES_DATA];
}

/** Refuses a set that would trust or bound on more global addresses than a `/8` or a `/16`. */
export function assertTrustable(set: IpRanges): void {
  const data = readRangesData(set);
  if (data.tooWide) throw tooWide(data.cidrs);
}

export function setContains(set: IpRanges, ip: IpBytes): boolean {
  return readRangesData(set).cidrs.some((cidr) => cidrContains(cidr, ip));
}

export function describeRanges(set: IpRanges): string {
  const data = readRangesData(set);
  const shown = data.cidrs.slice(0, 6).map(cidrText).join(", ");
  const more = data.cidrs.length > 6 ? ` and ${data.cidrs.length - 6} more` : "";
  return `${shown}${more}`;
}

export function cidrContains(cidr: Cidr, ip: IpBytes): boolean {
  if (cidr.version !== ip.version) return false;
  return prefixMatches(cidr.bytes, ip.bytes, cidr.prefix);
}

/** Whether `inner` lies entirely inside `outer`. */
export function cidrWithin(inner: Cidr, outer: Cidr): boolean {
  return (
    inner.version === outer.version &&
    inner.prefix >= outer.prefix &&
    prefixMatches(outer.bytes, inner.bytes, outer.prefix)
  );
}

/** Whether every address of `inner` is in one of `outer` too, however each of them is cut into ranges. */
export function isWithin(inner: IpRanges, outer: readonly IpRanges[]): boolean {
  const cidrs = outer.flatMap((set) => readRangesData(set).cidrs);
  return readRangesData(inner).cidrs.every((cidr) => isCovered(cidr, cidrs));
}

/** Whether `by` has every address of `cidr`, if need be in several ranges together. */
export function isCovered(cidr: Cidr, by: readonly Cidr[]): boolean {
  if (by.some((outer) => cidrWithin(cidr, outer))) return true;
  const parts = by.filter((part) => cidrWithin(part, cidr));
  return parts.length > 0 && halves(cidr).every((half) => isCovered(half, parts));
}

/** The two ranges that a range of more than one address is made of. */
function halves({ version, bytes, prefix }: Cidr): readonly Cidr[] {
  const upper = bytes.slice();
  upper[prefix >> 3] = (upper[prefix >> 3] ?? 0) | (0x80 >> (prefix & 7));
  return [bytes, upper].map((half) => ({ version, bytes: half, prefix: prefix + 1 }));
}

export function cidrText(cidr: Cidr): string {
  return `${formatAddress({ version: cidr.version, bytes: cidr.bytes })}/${cidr.prefix}`;
}

/**
 * Parses one range: `address/prefix`, or a bare address as a single-address range. An IPv4-mapped range
 * of `/96` or longer becomes the IPv4 range it maps; a shorter one is refused. Host bits set under the
 * prefix are refused, since `10.0.0.5/24` is usually a typing mistake for something else.
 */
export function parseRange(text: string): Cidr | string {
  const slash = text.indexOf("/");
  const addressText = slash < 0 ? text : text.slice(0, slash);
  const prefixText = slash < 0 ? undefined : text.slice(slash + 1);
  const base = parseAddress(addressText, { asRangeBase: true });
  if (base === undefined) return `${quote(text)} is not a range`;
  let version = base.version;
  let bytes = base.bytes;
  const maxPrefix = version === 4 ? 32 : 128;
  let prefix = maxPrefix;
  if (prefixText !== undefined) {
    if (!DECIMAL.test(prefixText) || Number(prefixText) > maxPrefix)
      return `${quote(text)} has an invalid prefix`;
    prefix = Number(prefixText);
  }
  if (version === 6 && isMapped(bytes)) {
    if (prefix < 96) return `${quote(text)} is an IPv4-mapped range shorter than /96`;
    version = 4;
    bytes = bytes.slice(12, 16);
    prefix -= 96;
  }
  for (let bit = prefix; bit < bytes.length * 8; bit++) {
    if (((bytes[bit >> 3] ?? 0) >> (7 - (bit & 7))) & 1)
      return `${quote(text)} has host bits set under its prefix`;
  }
  return { version, bytes, prefix };
}

/** The start is enough to see what it is, since a list that was downloaded may hold a whole page. */
function quote(text: string): string {
  return JSON.stringify(text.length > 60 ? `${text.slice(0, 60)}…` : text);
}

/** Text that parses as an address or a range: never a valid reason, since it was meant as a value. */
function looksLikeAddressOrRange(text: string): boolean {
  return typeof parseRange(trimSpacesAndTabs(text)) !== "string";
}

/** A reason for a declaration that may be left out. */
export function optionalReason(reason: unknown, what: string): string | undefined {
  return reason === undefined ? undefined : validReason(reason, what);
}

/** A reason for a declaration: non-empty text that is not an address or a range. */
export function validReason(reason: unknown, what: string): string {
  if (typeof reason !== "string" || !VISIBLE.test(reason)) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_REASON,
      `${what} needs a reason, which describeSettings() prints`,
    );
  }
  if (looksLikeAddressOrRange(reason)) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_REASON,
      `the reason given for ${what} is an address or a range (${JSON.stringify(reason)}); it should say what makes the declaration true`,
    );
  }
  return reason;
}

function rangesObject(data: RangesData) {
  return {
    has(ip: string): boolean {
      const bytes = parseAddress(ip);
      return bytes !== undefined && data.cidrs.some((cidr) => cidrContains(cidr, bytes));
    },
    exclusive: data.exclusive,
    [RANGES_DATA]: data,
  };
}

function makeRanges(data: RangesData): IpRanges {
  return Object.freeze(rangesObject(data)) as unknown as IpRanges;
}

/** What to write here for the names that `trust proxy` and `trustProxy` have for ranges. */
const NAMED_ELSEWHERE: ReadonlyMap<string, string> = new Map([
  ["loopback", "specialRanges.loopback"],
  ["linklocal", "specialRanges.linkLocal"],
  ["uniquelocal", "ipRanges([specialRanges.privateIpv4, specialRanges.uniqueLocal])"],
]);

function rangeOrThrow(text: string): Cidr {
  const parsed = parseRange(text);
  if (typeof parsed !== "string") return parsed;
  const quoted = quote(text);
  const named = NAMED_ELSEWHERE.get(text);
  let message = parsed;
  if (named !== undefined)
    message = `${quoted} is not a range; write ${named} instead, inside ipRanges([...]) if the list holds more`;
  else if (text.includes(","))
    message = `${quoted} holds more than one range; write a text for each, as text.split(",") does`;
  throw new HopwalkConfigError(ConfigErrorCode.INVALID_RANGE, message);
}

/** Parses one of the library's own ranges. */
export function cidrOrThrow(text: string): Cidr {
  const parsed = parseRange(text);
  if (typeof parsed === "string")
    throw new Error(`hopwalk: a built-in range is invalid: ${parsed}`);
  return parsed;
}

function prefixMatches(network: Uint8Array, address: Uint8Array, prefix: number): boolean {
  const whole = prefix >> 3;
  for (let i = 0; i < whole; i++) if (network[i] !== address[i]) return false;
  const rest = prefix & 7;
  const mask = (0xff << (8 - rest)) & 0xff;
  return ((network[whole] ?? 0) & mask) === ((address[whole] ?? 0) & mask);
}

export function cidrSize(cidr: Cidr): bigint {
  return 2n ** BigInt((cidr.version === 4 ? 32 : 128) - cidr.prefix);
}

/** The addresses of a range outside the uncounted space, which is made of disjoint ranges. */
function globalSize(cidr: Cidr): bigint {
  let size = cidrSize(cidr);
  for (const space of UNCOUNTED_SPACE) {
    if (cidrWithin(cidr, space)) return 0n;
    if (cidrWithin(space, cidr)) size -= cidrSize(space);
  }
  return size;
}

function exceedsWidth(cidrs: readonly Cidr[]): boolean {
  let ipv4 = 0n;
  let ipv6 = 0n;
  for (const cidr of cidrs) {
    if (cidr.version === 4) ipv4 += globalSize(cidr);
    else ipv6 += globalSize(cidr);
  }
  return ipv4 > IPV4_LIMIT || ipv6 > IPV6_LIMIT;
}

function tooWide(cidrs: readonly Cidr[]): HopwalkConfigError {
  const shown = cidrs.slice(0, 4).map(cidrText).join(", ");
  return new HopwalkConfigError(
    ConfigErrorCode.RANGE_TOO_WIDE,
    `the ranges ${shown}${cidrs.length > 4 ? " and more" : ""} hold more global addresses than a /8 (IPv4) or a /16 (IPv6); a set that wide would trust, let in or refuse almost anyone`,
  );
}
