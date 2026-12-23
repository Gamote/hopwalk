import { EntryList, isToken, readAddress, type SingleRead } from "./headers.js";

/** An address as `for` has it: IPv6 in brackets, and after either kind a port or a made-up name for one. */
const NODE = /^(?:\[(?=[0-9a-f.]*:)([0-9a-f:.]+)\]|([0-9.]+))(?::(?:[0-9]{1,5}|_[0-9a-z._-]+))?$/i;
/** What a proxy writes that doesn't know the address, or doesn't tell it. */
const HIDDEN = /^(?:unknown|_[0-9a-z._-]+)(?::(?:[0-9]{1,5}|_[0-9a-z._-]+))?$/i;
const QUOTED = /^"((?:[^"\\]|\\.)*)"$/;
/**
 * No real host has one of these. A proxy that copies `Host` into its entry as it came would let the
 * visitor end that entry with them, and begin one of their own.
 */
const ENDS_AN_ENTRY = /["\\,;]/;

/** The names and values of an entry; undefined for one that isn't well formed. */
type Values = ReadonlyMap<string, string> | undefined;

/**
 * The standard `Forwarded` header of RFC 7239. The ends of an entry are found from the right as well, so an
 * open quote or any other text that a visitor wrote before it changes nothing. That holds only while nothing
 * of the visitor's stands inside the entry, which is why `Host` is checked too.
 */
export class Forwarded extends EntryList {
  private readonly hostIsUnsafe: boolean;

  /** `host` is the `Host` header of the same request. */
  constructor(raw: string | null, host: string | null) {
    super(raw);
    this.hostIsUnsafe = host !== null && ENDS_AN_ENTRY.test(host);
  }

  /** The value of `name` in one entry, without its quotes; undefined when the entry can't be read. */
  value(index: number, name: "host" | "proto"): string | undefined {
    const text = this.hostIsUnsafe ? undefined : this.entry(index);
    return text === undefined ? undefined : valuesIn(text)?.get(name);
  }

  protected commaBefore(raw: string, end: number): number {
    let isQuoted = false;
    for (let at = end - 1; at >= 0; at -= 1) {
      if (raw[at] === "," && !isQuoted) return at;
      if (isQuote(raw, at)) isQuoted = !isQuoted;
    }
    return -1;
  }

  /** A port needs no setting of its own here, since the standard says how it is written. */
  protected readEntry(text: string): SingleRead {
    const { length } = text;
    if (this.hostIsUnsafe)
      return { kind: "invalid", length, because: "Host has a character that no host name has" };
    const values = valuesIn(text);
    if (values === undefined)
      return { kind: "invalid", length, because: "it isn't an entry such as for=203.0.113.7" };
    const node = values.get("for");
    if (node === undefined) return { kind: "missing", because: "its entry has no for" };
    if (HIDDEN.test(node))
      return { kind: "missing", because: "its entry has a hidden name in place of an address" };
    const [, ipv6, ipv4] = NODE.exec(node) ?? [];
    const read = readAddress(ipv6 ?? ipv4 ?? "");
    return read.kind === "address"
      ? { ...read, length }
      : { kind: "invalid", length, because: "its for is no address" };
  }
}

/** Whether a quote begins or ends a quoted text, and isn't a character inside one. */
function isQuote(text: string, at: number): boolean {
  if (text[at] !== '"') return false;
  let backslashes = 0;
  while (text[at - 1 - backslashes] === "\\") backslashes += 1;
  return backslashes % 2 === 0;
}

function valuesIn(entry: string): Values {
  const values = new Map<string, string>();
  for (const pair of pairsIn(entry)) {
    if (pair === "") continue;
    const equals = pair.indexOf("=");
    const name = pair.slice(0, Math.max(equals, 0)).toLowerCase();
    if (!isToken(name) || values.has(name)) return undefined;
    const value = pair.slice(equals + 1);
    const quoted = QUOTED.exec(value)?.[1];
    // A quote anywhere else is half of a pair, and nobody knows where that one ends.
    if (quoted === undefined && value.includes('"')) return undefined;
    values.set(name, quoted?.replace(/\\(.)/g, "$1") ?? value);
  }
  return values;
}

/** The parts between the semicolons that stand outside quotes. */
function pairsIn(entry: string): readonly string[] {
  const pairs: string[] = [];
  let isQuoted = false;
  let from = 0;
  for (let at = 0; at < entry.length; at += 1) {
    if (isQuote(entry, at)) isQuoted = !isQuoted;
    else if (entry[at] === ";" && !isQuoted) {
      pairs.push(entry.slice(from, at).trim());
      from = at + 1;
    }
  }
  pairs.push(entry.slice(from).trim());
  return pairs;
}
