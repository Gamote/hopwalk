/** An address as bytes: 4 for IPv4, 16 for IPv6. Validity, canonical text and range membership all derive from these. */
export interface IpBytes {
  readonly version: 4 | 6;
  readonly bytes: Uint8Array;
}

/** The longest text read as one address; a longer value is invalid without being looked at further. */
const MAX_VALUE_LENGTH = 64;

export interface ParseOptions {
  /** `a.b.c.d:port` and `[v6]:port` are accepted and the port dropped. */
  readonly allowPort?: boolean | undefined;
  /**
   * A `%zone` suffix is dropped. Only the connection's own address may carry one. Its characters are not
   * checked: the operating system writes it, and a network card can have almost any name.
   */
  readonly allowZone?: boolean | undefined;
  /** For the base of a range: `0.0.0.0` and `::` are accepted and an IPv4-mapped address is kept as IPv6. */
  readonly asRangeBase?: boolean | undefined;
}

const DECIMAL_OCTET = /^(?:0|[1-9][0-9]{0,2})$/;
const HEX_GROUP = /^[0-9a-fA-F]{1,4}$/;
const PORT = /^(?:0|[1-9][0-9]{0,4})$/;

/**
 * Parses one address under the strict rules: four decimal parts without leading zeros, or RFC 4291
 * text; spaces and tabs trimmed at either end, any other whitespace or control character invalid;
 * an IPv4-mapped IPv6 address unmapped by its bytes; `0.0.0.0` and `::` invalid.
 */
export function parseAddress(text: unknown, options: ParseOptions = {}): IpBytes | undefined {
  if (typeof text !== "string" || text.length > MAX_VALUE_LENGTH) return undefined;
  let value = trimSpacesAndTabs(text);
  if (options.allowZone) {
    const percent = value.indexOf("%");
    if (percent > 0 && value.includes(":")) value = value.slice(0, percent);
  }
  if (options.allowPort) {
    const withoutPort = stripPort(value);
    if (withoutPort === undefined) return undefined;
    value = withoutPort;
  }
  const parsed = value.includes(":") ? parseIpv6(value) : parseIpv4(value);
  if (parsed === undefined) return undefined;
  if (options.asRangeBase) return parsed;
  const unmapped = unmap(parsed);
  return isUnspecified(unmapped) ? undefined : unmapped;
}

/** Whether two parsed addresses are the same one, however they were written. */
export function sameAddress(a: IpBytes, b: IpBytes): boolean {
  return a.version === b.version && a.bytes.every((byte, index) => byte === b.bytes[index]);
}

/** The canonical text of an address: dotted decimal, or RFC 5952 for IPv6. */
export function formatAddress(ip: IpBytes): string {
  if (ip.version === 4) return Array.from(ip.bytes).join(".");
  const groups: number[] = [];
  for (let i = 0; i < 16; i += 2) groups.push(((ip.bytes[i] ?? 0) << 8) | (ip.bytes[i + 1] ?? 0));
  let bestStart = -1;
  let bestLength = 0;
  for (let i = 0; i < 8; ) {
    if (groups[i] !== 0) {
      i++;
      continue;
    }
    let end = i;
    while (end < 8 && groups[end] === 0) end++;
    if (end - i > bestLength) {
      bestStart = i;
      bestLength = end - i;
    }
    i = end;
  }
  const hex = groups.map((group) => group.toString(16));
  if (bestLength < 2) return hex.join(":");
  const head = hex.slice(0, bestStart).join(":");
  const tail = hex.slice(bestStart + bestLength).join(":");
  return `${head}::${tail}`;
}

/**
 * Parses text as an address under the library's strict rules and returns its canonical form, or
 * `undefined` when it is not an address. Proof of spelling, not of trust: anyone can send any address.
 * No port, no zone, at most 64 characters.
 */
export function parseIp(text: string): string | undefined {
  const parsed = parseAddress(text);
  return parsed === undefined ? undefined : formatAddress(parsed);
}

export function trimSpacesAndTabs(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && isSpaceOrTab(value.charCodeAt(start))) start++;
  while (end > start && isSpaceOrTab(value.charCodeAt(end - 1))) end--;
  return value.slice(start, end);
}

function isSpaceOrTab(code: number): boolean {
  return code === 0x20 || code === 0x09;
}

/**
 * The address without its port, or undefined when the port or the brackets are not in one of the two
 * forms. An IPv6 address without brackets that could end in a port is refused, since
 * `2001:db8::1:4653` is an address itself and `2001:db8::1` with port 4653.
 */
function stripPort(value: string): string | undefined {
  if (value.startsWith("[")) {
    const close = value.indexOf("]:");
    const address = value.slice(1, close);
    const isBracketedIpv6 = close > 0 && address.includes(":");
    return isBracketedIpv6 && validPort(value.slice(close + 2)) ? address : undefined;
  }
  const lastColon = value.lastIndexOf(":");
  if (lastColon < 0) return value;
  const address = value.slice(0, lastColon);
  const endsInPort = validPort(value.slice(lastColon + 1));
  if (!address.includes(":")) return endsInPort ? address : undefined;
  return endsInPort && parseIpv6(address) !== undefined ? undefined : value;
}

function validPort(text: string): boolean {
  return PORT.test(text) && Number(text) <= 65535;
}

function parseIpv4(value: string): IpBytes | undefined {
  const parts = value.split(".");
  if (parts.length !== 4) return undefined;
  const bytes = new Uint8Array(4);
  for (let i = 0; i < 4; i++) {
    const part = parts[i];
    if (part === undefined || !DECIMAL_OCTET.test(part)) return undefined;
    const octet = Number(part);
    if (octet > 255) return undefined;
    bytes[i] = octet;
  }
  return { version: 4, bytes };
}

function parseIpv6(value: string): IpBytes | undefined {
  const doubleColon = value.indexOf("::");
  const head = doubleColon >= 0 ? value.slice(0, doubleColon) : value;
  const tail = doubleColon >= 0 ? value.slice(doubleColon + 2) : "";
  const headGroups = parseGroups(head, doubleColon < 0);
  const tailGroups = parseGroups(tail, true);
  if (headGroups === undefined || tailGroups === undefined) return undefined;
  const count = headGroups.length + tailGroups.length;
  if (doubleColon >= 0 ? count > 7 : count !== 8) return undefined;
  const groups = [...headGroups, ...new Array<number>(8 - count).fill(0), ...tailGroups];
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    const group = groups[i] ?? 0;
    bytes[i * 2] = group >> 8;
    bytes[i * 2 + 1] = group & 0xff;
  }
  return { version: 6, bytes };
}

/** The 16-bit groups of one side of `::`; a trailing dotted IPv4 part counts as two, and only last. */
function parseGroups(side: string, mayEndInIpv4: boolean): number[] | undefined {
  if (side === "") return [];
  const parts = side.split(":");
  const groups: number[] = [];
  for (const [i, part] of parts.entries()) {
    if (part.includes(".")) {
      if (i !== parts.length - 1 || !mayEndInIpv4) return undefined;
      const ipv4 = parseIpv4(part);
      if (ipv4 === undefined) return undefined;
      const [a = 0, b = 0, c = 0, d = 0] = ipv4.bytes;
      groups.push((a << 8) | b, (c << 8) | d);
      continue;
    }
    if (!HEX_GROUP.test(part)) return undefined;
    groups.push(Number.parseInt(part, 16));
  }
  return groups;
}

/** Whether 16 bytes are an IPv4-mapped address, `::ffff:a.b.c.d`. */
export function isMapped(bytes: Uint8Array): boolean {
  for (let i = 0; i < 10; i++) if (bytes[i] !== 0) return false;
  return bytes[10] === 0xff && bytes[11] === 0xff;
}

function unmap(ip: IpBytes): IpBytes {
  return ip.version === 6 && isMapped(ip.bytes)
    ? { version: 4, bytes: ip.bytes.slice(12, 16) }
    : ip;
}

function isUnspecified(ip: IpBytes): boolean {
  return ip.bytes.every((byte) => byte === 0);
}
