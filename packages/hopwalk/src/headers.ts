import type { HeaderSource } from "./input.js";
import { type IpBytes, parseAddress } from "./ip-parse.js";

export const FORWARDED = "forwarded";
export const FORWARDED_FOR = "x-forwarded-for";
/** The headers to which each proxy adds entries at the end, by the key in `reads` that counts its own. */
export const ENTRY_HEADERS = { forwardedFor: "X-Forwarded-For", forwarded: "Forwarded" } as const;
export type EntryHeader = keyof typeof ENTRY_HEADERS;
export const ENTRY_HEADER_KEYS = Object.keys(ENTRY_HEADERS) as readonly EntryHeader[];
export const FORWARDED_PROTO = "x-forwarded-proto";
export const FORWARDED_HOST = "x-forwarded-host";

/** The headers in which proxies, CDNs and hosts send the visitor's address, and that `reads` can take. */
export const ADDRESS_HEADERS: readonly string[] = [
  FORWARDED_FOR,
  FORWARDED,
  "x-real-ip",
  "x-client-ip",
  "true-client-ip",
  "cf-connecting-ip",
  "fastly-client-ip",
  "cloudfront-viewer-address",
  "x-azure-socketip",
  "client-ip",
  "do-connecting-ip",
  "fly-client-ip",
  "x-vercel-forwarded-for",
  "x-envoy-external-address",
];

/**
 * Every header that tells a service behind the app something about the visitor: their address, or the
 * protocol or host they used. Beside these it is each one that begins with `x-forwarded`.
 */
export const VISITOR_HEADERS: readonly string[] = [
  ...ADDRESS_HEADERS,
  "forwarded-for",
  "x-original-forwarded-for",
  "x-original-for",
  "x-cluster-client-ip",
  "x-remote-ip",
  "x-remote-addr",
  "cf-connecting-ipv6",
  "cf-pseudo-ipv4",
  "x-azure-clientip",
  "x-appengine-user-ip",
  "x-nf-client-connection-ip",
  "proxy-client-ip",
  "wl-proxy-client-ip",
  "x-proxyuser-ip",
  "x-original-proto",
  "x-original-host",
  "x-scheme",
  "x-url-scheme",
  "front-end-https",
  "cf-visitor",
  "cloudfront-forwarded-proto",
];

/** Those that more than one product writes, so that they don't tell which proxy a request came through. */
export const SHARED_ADDRESS_HEADERS: readonly string[] = [
  "x-real-ip",
  "x-client-ip",
  "true-client-ip",
];

const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/** An ASCII HTTP token: the form every configured name takes. */
export function isToken(name: unknown): name is string {
  return typeof name === "string" && TOKEN.test(name);
}

/** The app's header source broke its contract: the request resolves to `INTERNAL_ERROR`. */
export class HeaderSourceError extends Error {
  constructor(message: string, options?: { readonly cause: unknown }) {
    super(`hopwalk: ${message}`, options);
    this.name = "HeaderSourceError";
  }
}

/**
 * The request's headers as the library reads them: the app's `get` called at most once per name, its
 * answer checked against the contract, and the same view handed to every user function, so every
 * reader sees one value. A throw from the app's `get`, or an answer that is neither text nor `null`,
 * is remembered and rethrown as a `HeaderSourceError` wherever it starts.
 */
export class RequestHeaders {
  readonly view: HeaderSource;
  failure: HeaderSourceError | undefined;
  private readonly values = new Map<string, string | null>();
  private readonly source: unknown;

  constructor(source: unknown) {
    this.source = source;
    this.view = Object.freeze({ get: (name: string) => this.get(name) });
  }

  /** Whether one of these came; false when the headers can't be read. For a hint, never for an address. */
  anyCame(names: readonly string[]): boolean {
    try {
      return names.some((name) => this.get(name) !== null);
    } catch {
      return false;
    }
  }

  /** Finds the app's headers again without keeping them in memory: undefined once nothing else holds them. */
  weakly(): () => HeaderSource | undefined {
    const { source } = this;
    // Not every platform has WeakRef: Cloudflare Workers only from a certain compatibility date.
    if (typeof WeakRef === "undefined" || typeof source !== "object" || source === null)
      return () => undefined;
    const held = new WeakRef(source as HeaderSource);
    return () => held.deref();
  }

  get(name: string): string | null {
    const key = String(name).toLowerCase();
    if (this.failure !== undefined) throw this.failure;
    if (this.values.has(key)) return this.values.get(key) ?? null;
    let value: unknown;
    try {
      const get = (this.source as { get?: unknown } | null)?.get;
      if (typeof get !== "function") throw new Error("no get function");
      value = get.call(this.source, key);
    } catch (cause) {
      this.failure = new HeaderSourceError("the headers' get threw", { cause });
      throw this.failure;
    }
    if (value !== null && typeof value !== "string") {
      this.failure = new HeaderSourceError("the headers' get returned neither a string nor null");
      throw this.failure;
    }
    this.values.set(key, value);
    return value;
  }
}

/** The outcome of reading a header that must hold one address. */
export type SingleRead =
  | {
      readonly kind: "missing";
      /** Of a list that is there but too short: the entries it has, and those it needs. */
      readonly entries?: { readonly found: number; readonly needed: number };
      /** What came in place of an address, for `explain()`. */
      readonly because?: string;
    }
  | { readonly kind: "duplicate"; readonly length: number }
  | {
      readonly kind: "invalid";
      readonly length: number;
      /** For `explain()`, where the text alone doesn't show it. */
      readonly because?: string;
    }
  | { readonly kind: "address"; readonly ip: IpBytes; readonly length: number };

/**
 * Reads a single-address value. Absent is `missing`; a comma, which is also what two lines become when
 * joined, is `duplicate`; anything that does not parse, an empty value included, is `invalid`.
 */
export function readSingle(
  value: string | null,
  options: { readonly allowPort?: boolean } = {},
): SingleRead {
  if (value === null) return { kind: "missing" };
  if (value.includes(",")) return { kind: "duplicate", length: value.length };
  return readAddress(value, options);
}

/** Reads text that must be one address and nothing else. */
export function readAddress(
  text: string,
  options: { readonly allowPort?: boolean } = {},
): SingleRead {
  const ip = parseAddress(text, { allowPort: options.allowPort === true });
  return ip === undefined
    ? { kind: "invalid", length: text.length }
    : { kind: "address", ip, length: text.length };
}

/**
 * A header to which each proxy adds an entry at the end, every line joined in order, read from the right
 * one entry at a time. Entries left of what the proxies read are never split out, let alone parsed.
 */
export abstract class EntryList {
  private readonly entries: string[] = [];
  private end: number;
  protected readonly raw: string | null;

  constructor(raw: string | null) {
    this.raw = raw;
    this.end = raw === null ? -1 : raw.length;
  }

  /** The raw text of the entry `index` places from the right, or undefined when there are fewer. */
  entry(index: number): string | undefined {
    while (this.entries.length <= index && this.end >= 0 && this.raw !== null) {
      // At 0 the leftmost entry is the empty text before a leading comma, and the last one.
      const comma = this.end === 0 ? -1 : this.commaBefore(this.raw, this.end);
      this.entries.push(this.raw.slice(comma + 1, this.end));
      this.end = comma;
    }
    return this.entries[index];
  }

  /** Reads one entry as an address. */
  read(index: number, options: { readonly allowPort?: boolean } = {}): SingleRead {
    const text = this.entry(index);
    if (text !== undefined) return this.readEntry(text, options);
    return this.raw === null
      ? { kind: "missing" }
      : { kind: "missing", entries: { found: this.entries.length, needed: index + 1 } };
  }

  /** Where the entry that ends at `end` begins: its comma, or -1 for the leftmost one. */
  protected abstract commaBefore(raw: string, end: number): number;
  protected abstract readEntry(text: string, options: { readonly allowPort?: boolean }): SingleRead;
}

/** `X-Forwarded-For`, whose entries are addresses. */
export class ForwardedFor extends EntryList {
  protected commaBefore(raw: string, end: number): number {
    return raw.lastIndexOf(",", end - 1);
  }

  protected readEntry(text: string, options: { readonly allowPort?: boolean }): SingleRead {
    return readAddress(text, options);
  }
}
