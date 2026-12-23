import { type IpBytes, parseAddress } from "./ip-parse.js";
import { optionalReason } from "./ip-ranges.js";

/** The name `via` and `stoppedAt` give the connection itself; no proxy may take it. */
export const CONNECTION = "connection";

/** The kind of a `Connection`. `UNREADABLE` is made only by the library. */
export const ConnectionKind = {
  TCP: "TCP",
  UNIX_SOCKET: "UNIX_SOCKET",
  PROXY_PROTOCOL: "PROXY_PROTOCOL",
  PLATFORM: "PLATFORM",
  UNREADABLE: "UNREADABLE",
} as const;
export type ConnectionKind = (typeof ConnectionKind)[keyof typeof ConnectionKind];

declare const UNREADABLE_BRAND: unique symbol;

/**
 * The request's headers with Fetch semantics: every line of a header joined in order with ", ",
 * `""` for a present empty value, and `null` only when no line exists. A Web `Headers` satisfies it.
 */
export interface HeaderSource {
  get(name: string): string | null;
}

/** A TCP peer; without `address`, the client left. `address` is text as the runtime gave it. */
export interface TcpConnection {
  readonly kind: typeof ConnectionKind.TCP;
  readonly address?: string | undefined;
}
/** A Unix socket: no address. Only a proxy with an `exclusiveConnection` is trusted on it. */
export interface UnixSocketConnection {
  readonly kind: typeof ConnectionKind.UNIX_SOCKET;
}
/** A TCP peer that sent a PROXY protocol header, whose source the app read; without `address`, the client left. */
export interface ProxyProtocolConnection {
  readonly kind: typeof ConnectionKind.PROXY_PROTOCOL;
  readonly address?: string | undefined;
  readonly source: string;
}
/**
 * A platform, such as AWS Lambda, called the app's code and handed it the request: the app never saw a
 * network connection. The client is `WEAK`, since hopwalk cannot see who else may call the code.
 *
 * On a platform that writes the visitor's address in a header, leave `address` out and read the header
 * with a proxy. On Vercel, which overwrites `X-Forwarded-For`:
 *
 * ```ts
 * const hopwalk = new Hopwalk({
 *   proxies: [
 *     proxy({
 *       name: "vercel",
 *       trust: exclusiveConnection("Vercel runs this function"),
 *       reads: { forwardedFor: 1 },
 *     }),
 *   ],
 * });
 * hopwalk.resolve({
 *   connection: { kind: ConnectionKind.PLATFORM, name: "vercel" },
 *   headers: request.headers,
 * });
 * ```
 *
 * The same on a Cloudflare Worker, with `reads: { header: "cf-connecting-ip" }`.
 */
export interface PlatformConnection {
  readonly kind: typeof ConnectionKind.PLATFORM;
  /** The platform, such as `"aws-lambda"`; `explain()` prints it. */
  readonly name: string;
  /**
   * The visitor's address, only from a field the platform itself fills in, such as `sourceIp` in a
   * Lambda event. Never from a header, which a visitor can write: a proxy in the settings reads those.
   */
  readonly address?: string | null | undefined;
  /**
   * The app's declaration that this is `STRONG`, with the reason nobody else can call the code, such as
   * "only the function URL may invoke the function". `explain()` prints it.
   */
  readonly treatAsStrong?: string | undefined;
  /**
   * How many `X-Forwarded-For` entries the platform itself appended, so that the proxy in front of it
   * reads its own. Default 0.
   */
  readonly forwardedFor?: number | undefined;
}
/** Made only by the library (`nodeInput`, the adapters, `unreadableInput()`): no check trusts a proxy on it. */
export interface UnreadableConnection {
  readonly kind: typeof ConnectionKind.UNREADABLE;
  readonly [UNREADABLE_BRAND]: true;
}
/**
 * The connection as a proxy's check sees it: a PROXY protocol connection without its source, which the
 * sender writes and only a trusted proxy's read may take.
 */
export type TrustConnection =
  | TcpConnection
  | UnixSocketConnection
  | { readonly kind: typeof ConnectionKind.PROXY_PROTOCOL; readonly address?: string | undefined }
  | PlatformConnection
  | UnreadableConnection;

/** How the request reached the app process. Always an object: a bare address would not say how it was learned. */
export type Connection =
  | TcpConnection
  | UnixSocketConnection
  | ProxyProtocolConnection
  | PlatformConnection
  | UnreadableConnection;

/** The protocol of a request, written as the frameworks write it. */
export type Protocol = "http" | "https";

export interface BaseInput {
  readonly connection: Connection;
  readonly headers: HeaderSource;
  /**
   * How this connection itself was made: `"https"` when your own server has the certificate, or on a
   * platform that takes nothing else. Never from a header: a proxy in the settings reads those, with
   * `reads.protocol`.
   */
  readonly protocol?: "http" | "https" | undefined;
}

/**
 * What `resolve` takes, and what a credential check and a `required` function receive. `request`
 * exists only when `Req` is given; a check that reads it annotates its parameter with this type, and
 * the settings declare `requestType`.
 */
export type HopwalkInput<Req = unknown> = unknown extends Req
  ? BaseInput
  : BaseInput & { readonly request: Req };

/** A request type a check asks for, or never when it asks for none, so that a union keeps every one asked for. */
export type NeedsRequest<R> = unknown extends R ? never : R;

/**
 * The input for a request that cannot be read, for an input builder's `catch`: it resolves to no
 * client and `INTERNAL_ERROR`, and no check trusts a proxy on it.
 */
export function unreadableInput(): HopwalkInput {
  const connection = Object.freeze({ kind: ConnectionKind.UNREADABLE }) as UnreadableConnection;
  return Object.freeze({ connection, headers: Object.freeze({ get: () => null }) });
}

/** The connection as the walk starts from it. Anything outside the forms below is unreadable. */
export type StartConnection =
  | { readonly kind: typeof ConnectionKind.TCP; readonly ip: IpBytes | undefined }
  | { readonly kind: typeof ConnectionKind.UNIX_SOCKET }
  | {
      readonly kind: typeof ConnectionKind.PROXY_PROTOCOL;
      readonly ip: IpBytes | undefined;
      readonly source: string;
    }
  | {
      readonly kind: typeof ConnectionKind.PLATFORM;
      readonly name: string;
      readonly ip: IpBytes | undefined;
      readonly treatAsStrong: string | undefined;
      readonly forwardedFor: number;
    }
  | { readonly kind: typeof ConnectionKind.UNREADABLE };

const UNREADABLE: StartConnection = { kind: ConnectionKind.UNREADABLE };

/** For a text that isn't an address, or a missing `source`. It can come from a request, not only from a mistake in the app. */
export const UNREADABLE_ADDRESS: StartConnection = { kind: ConnectionKind.UNREADABLE };

/** Which of the two it is. A request can change what an address says, but not that it is text. */
function unreadable(address: unknown): StartConnection {
  return typeof address === "string" ? UNREADABLE_ADDRESS : UNREADABLE;
}

/**
 * Reads the input's connection. `null`, `undefined` and an empty text mean an absent address on every
 * form; an address that is present and does not parse, a non-string address, a `treatAsStrong` that is
 * not a reason, a `forwardedFor` that is not a count, an unknown kind or anything that is not an object
 * make the connection unreadable.
 */
export function startConnection(connection: unknown): StartConnection {
  if (typeof connection !== "object" || connection === null) return UNREADABLE;
  const { kind, address } = connection as { kind?: unknown; address?: unknown };
  switch (kind) {
    case ConnectionKind.TCP: {
      const ip = connectionAddress(address, true);
      return ip === false ? unreadable(address) : { kind, ip };
    }
    case ConnectionKind.UNIX_SOCKET:
      return { kind };
    case ConnectionKind.PROXY_PROTOCOL: {
      const ip = connectionAddress(address, true);
      const { source } = connection as { source?: unknown };
      if (ip === false) return unreadable(address);
      return typeof source === "string" ? { kind, ip, source } : UNREADABLE_ADDRESS;
    }
    case ConnectionKind.PLATFORM: {
      const ip = connectionAddress(address, false);
      const {
        name,
        treatAsStrong,
        forwardedFor = 0,
      } = connection as { name?: unknown; treatAsStrong?: unknown; forwardedFor?: unknown };
      if (typeof name !== "string" || !isCount(forwardedFor)) return UNREADABLE;
      try {
        const reason = optionalReason(treatAsStrong, "treatAsStrong");
        if (ip === false) return unreadable(address);
        return { kind, name, ip, treatAsStrong: reason, forwardedFor };
      } catch {
        return UNREADABLE;
      }
    }
    default:
      return UNREADABLE;
  }
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** The parsed address, undefined when absent, or false when present and unreadable. */
function connectionAddress(address: unknown, allowZone: boolean): IpBytes | undefined | false {
  if (address === undefined || address === null || address === "") return undefined;
  return parseAddress(address, { allowZone }) ?? false;
}
