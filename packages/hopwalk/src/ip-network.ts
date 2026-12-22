import { ConfigErrorCode, HopwalkConfigError } from "./config-error.js";
import { formatAddress, type IpBytes, parseAddress } from "./ip-parse.js";
import { cidrContains, cidrOrThrow } from "./ip-ranges.js";
import type { NetworkSize } from "./literal-checks.js";

/** How many bits of an address name its network: 1 to 32 for IPv4, 1 to 128 for IPv6. */
export interface NetworkSizes {
  readonly ipv4: number;
  readonly ipv6: number;
}

/** Where a network carries IPv4 addresses inside IPv6 ones, each in the last four bytes (RFC 6052). */
const NAT64 = cidrOrThrow("64:ff9b::/96");

/** The IPv4 address that an address of `64:ff9b::/96` stands for; any other address as it is. */
export function withoutNat64(ip: IpBytes): IpBytes {
  return cidrContains(NAT64, ip) ? { version: 4, bytes: ip.bytes.slice(12) } : ip;
}

/**
 * The network that an address is in, as `203.0.113.0/24`, or the address alone when the size is its full
 * length. To shorten an address for a log, or to group addresses. Undefined for text that isn't an address.
 * Throws `HopwalkConfigError`, `INVALID_OPTION`, for a size that no network has.
 */
export function ipNetwork<V4 extends number, V6 extends number>(
  ip: string | undefined,
  sizes: {
    readonly ipv4: V4 & NetworkSize<V4, 32>;
    readonly ipv6: V6 & NetworkSize<V6, 128>;
  },
): string | undefined {
  const ipv4 = checkedSize(sizes?.ipv4, "ipv4", 32);
  const ipv6 = checkedSize(sizes?.ipv6, "ipv6", 128);
  const parsed = parseAddress(ip);
  if (parsed === undefined) return undefined;
  const { version, bytes } = withoutNat64(parsed);
  const size = version === 4 ? ipv4 : ipv6;
  const network = bytes.map((byte, index) => byte & (0xff00 >> bitsOfByte(size, index)));
  const text = formatAddress({ version, bytes: network });
  return size === bytes.length * 8 ? text : `${text}/${size}`;
}

/** How many bits of one byte belong to the network. */
function bitsOfByte(size: number, index: number): number {
  return Math.min(8, Math.max(0, size - index * 8));
}

export function isNetworkSize(size: unknown, most: number): size is number {
  return typeof size === "number" && Number.isInteger(size) && size >= 1 && size <= most;
}

function checkedSize(size: unknown, name: string, most: number): number {
  if (isNetworkSize(size, most)) return size;
  throw new HopwalkConfigError(
    ConfigErrorCode.INVALID_OPTION,
    `${name} is the size of a network in bits, a whole number from 1 to ${most}`,
  );
}
