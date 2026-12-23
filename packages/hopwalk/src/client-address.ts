import type { Anomaly, AnomalyClass, AnomalyData } from "./anomalies.js";
import { Assurance, isAtLeast } from "./assurance.js";
import { stopReasonLink } from "./docs-links.js";
import { FORWARDED } from "./headers.js";
import { ConnectionKind, type HeaderSource } from "./input.js";
import { ipNetwork, type NetworkSizes } from "./ip-network.js";
import { formatAddress, type IpBytes } from "./ip-parse.js";
import type { NetworkSize } from "./literal-checks.js";
import { type HeadersLike, nextHeaders } from "./next-headers.js";
import type { ProtocolReading } from "./protocol.js";
import { rateLimitSizes } from "./rate-limit-sizes.js";
import type { ReadLog } from "./request-state.js";
import type { StopReason } from "./stop-reason.js";
import { type ProxyRecordData, ProxyStatus } from "./walk.js";
import { WarningCode, type Warnings } from "./warnings.js";

interface ResultExtra {
  readonly codes: object;
  readonly reasons: string;
}

/** An address with where it came from and how far it can be trusted. */
export interface Located<Via extends string, A extends Assurance> {
  readonly ip: string;
  readonly version: 4 | 6;
  /** The proxy that reported it, or `connection`. */
  readonly via: Via;
  readonly assurance: A;
  /** An address that belongs to a component, not a person. */
  readonly infrastructure: boolean;
}
/** What `clientWith` returns: an address with at least the assurance asked for, never infrastructure. */
export interface AcceptedClient<Via extends string, A extends Assurance> extends Located<Via, A> {
  readonly infrastructure: false;
}

/** The accepted client for `minimumAssurance: A`: `STRONG` where `STRONG` was asked for, either one otherwise. */
export type Accepted<H extends string, A extends Assurance> = AcceptedClient<
  H | "connection",
  typeof Assurance.WEAK extends A ? Assurance : A
>;

/** One proxy's outcome in a result. */
export interface ProxyRecord<N extends string, R extends string = StopReason> {
  readonly name: N;
  readonly status: ProxyStatus;
  /** `STRONG` or `WEAK`, by how the proxy was trusted; undefined when it was not. */
  readonly assurance: Assurance | undefined;
  /** The proxy's report, when it gave one. */
  readonly reported?: string;
  /** Why the walk stopped here, when it did. */
  readonly reason?: R;
}

/**
 * The connection as the result reports it. `ip` is the TCP peer or the address a platform gave, parsed; a
 * PROXY source never appears here.
 */
export type ResultConnection =
  | { readonly kind: typeof ConnectionKind.TCP; readonly ip: string | undefined }
  | { readonly kind: typeof ConnectionKind.UNIX_SOCKET; readonly ip: undefined }
  | { readonly kind: typeof ConnectionKind.PROXY_PROTOCOL; readonly ip: string | undefined }
  | {
      readonly kind: typeof ConnectionKind.PLATFORM;
      readonly ip: string | undefined;
      readonly name: string;
    }
  | { readonly kind: typeof ConnectionKind.UNREADABLE; readonly ip: undefined };

/** The fields for a log line, also what `toJSON()` returns. */
export interface LogFields<
  H extends string = string,
  Code extends string = string,
  R extends string = string,
> {
  readonly clientIp: string | undefined;
  readonly clientVia: H | "connection" | undefined;
  readonly clientAssurance: Assurance | undefined;
  readonly fullyTrusted: boolean;
  /** Whether the client's address belongs to a component, not a person. */
  readonly infrastructure: boolean;
  readonly stoppedAt: { readonly proxy: H | "connection"; readonly reason: R } | undefined;
  readonly anomalies: readonly Code[];
  readonly anomaliesDropped: number;
}

/** Every view, for a result type written without type arguments. */
interface AnyViews {
  readonly [name: string]: unknown;
}
interface AnyResultExtra {
  readonly codes: Readonly<Record<string, AnomalyClass>>;
  readonly reasons: string;
}

/** What `resolve` returns. Without type arguments, any result. */
// biome-ignore lint/style/useConsistentTypeDefinitions: as an interface, the casts to ResultOfTypes in adapter.ts and hopwalk.ts fail to type-check (TS2352)
export type ClientAddress<
  Views extends object = AnyViews,
  X extends ResultExtra = AnyResultExtra,
  H extends keyof Views & string = keyof Views & string,
> = {
  /**
   * The address hopwalk ended at, for a log. It can be a proxy's own address instead of the visitor's
   * when `fullyTrusted` is false, so a decision, such as a rate limit or an allow-list, takes `visitor`
   * or the client from `clientWith`, which check that too.
   */
  readonly client: Located<H | "connection", Assurance> | undefined;
  readonly connection: ResultConnection;
  /**
   * Whether the request came the way the settings describe: no required proxy was skipped, every
   * trusted proxy reported an address and none objected, and the client is not infrastructure.
   * `client.assurance` says how strong that trust is.
   */
  readonly fullyTrusted: boolean;
  readonly stoppedAt:
    | { readonly proxy: H | "connection"; readonly reason: StopReason | X["reasons"] }
    | undefined;
  readonly proxies: readonly ProxyRecord<H, StopReason | X["reasons"]>[];
  readonly anomalies: readonly Anomaly<X["codes"], H>[];
  /** Suspicious and info anomalies dropped by the cap of 16. */
  readonly anomaliesDropped: number;
  /** A proxy's record and its view; the view only when the proxy's read gave a report. */
  at<N extends H>(
    name: N,
  ): ProxyRecord<N, StopReason | X["reasons"]> & { readonly view: Views[N] | undefined };
  /**
   * The visitor, when the settings' `minimumAssurance` is reached; otherwise undefined. The same as
   * `clientWith({ minimumAssurance })` with that assurance.
   */
  readonly visitor: Accepted<H, Assurance> | undefined;
  /**
   * The client when it has at least the assurance asked for, the result is fully trusted (unless
   * `requireFullyTrusted: false`), and it is not infrastructure; otherwise undefined.
   */
  clientWith<A extends Assurance>(accept: {
    /** The lowest assurance to accept: `"WEAK"` also takes a `STRONG` client, `"STRONG"` never a `WEAK` one. */
    readonly minimumAssurance: A;
    readonly requireFullyTrusted?: boolean | undefined;
  }): Accepted<H, A> | undefined;
  /**
   * Whether `client` used `http` or `https`, as the proxy that reported it says, or as the app's own
   * connection shows when it came without one. Undefined when nobody says it.
   */
  readonly protocol: "http" | "https" | undefined;
  /**
   * The headers for a request to another service of yours: `X-Forwarded-For` with the address that
   * `visitor` has, and `X-Forwarded-Proto` with `protocol`, each left out when there is none. To pass a
   * request on, give it that request's headers: they stay, except `Connection` and those that name a
   * visitor or that these settings read, whoever wrote them, those of `secretHeader` included. hopwalk
   * can't see what a `credential` of your own reads, so take a secret that it checks out yourself. Never
   * for another company's service, which would learn your visitor's address.
   */
  headersForNextService(headers?: HeadersLike): Record<string, string>;
  /**
   * The key to count this request by in a rate limit, always a text. It is the visitor's address, or the
   * last one that hopwalk could believe, so never show it as the visitor. An IPv4 address stays whole, and
   * IPv6 addresses count by their `/64`, unless `ipv6` gives another size. Never throws: a size that no
   * network has counts as if it were left out, with the warning `RATE_LIMIT_SIZE_INVALID`.
   */
  rateLimitKey<V4 extends number, V6 extends number>(sizes?: {
    readonly ipv4?: (V4 & NetworkSize<V4, 32>) | undefined;
    readonly ipv6?: (V6 & NetworkSize<V6, 128>) | undefined;
  }): string;
  logFields(): LogFields<H, keyof X["codes"] & string, StopReason | X["reasons"]>;
  /** The same as `logFields()`, so that `JSON.stringify` and loggers that serialise objects write the same fields. */
  toJSON(): LogFields<H, keyof X["codes"] & string, StopReason | X["reasons"]>;
  /** How the result came about: parsed addresses, codes and lengths, never a raw header value. */
  explain(): string;
};

/** An address with where it came from, as the core holds it. */
interface LocatedData {
  readonly ip: IpBytes;
  readonly via: string;
  readonly assurance: Assurance;
  readonly infrastructure: boolean;
}

/** Everything a result reports, computed once by the core. */
export interface ResultData {
  readonly client: LocatedData | undefined;
  readonly connection: ResultConnection;
  /** The app's reason a platform's connection is `STRONG`. */
  readonly treatAsStrong: string | undefined;
  readonly fullyTrusted: boolean;
  /** Whether a proxy objected to an address on the way, so that a stranger may have chosen `client`. */
  readonly objected: boolean;
  readonly stoppedAt: { readonly proxy: string; readonly reason: string } | undefined;
  /** Whether the walk got past every proxy, so that `stoppedAt` is no reason for anything. */
  readonly isComplete: boolean;
  readonly listed: readonly string[];
  readonly records: ReadonlyMap<string, ProxyRecordData>;
  readonly views: ReadonlyMap<string, unknown>;
  readonly anomalies: readonly AnomalyData[];
  readonly anomaliesDropped: number;
  readonly reads: readonly ReadLog[];
  readonly protocol: ProtocolReading;
  /** Finds the request's headers, for `explain()`; undefined when they are gone or could not be read. */
  readonly headers: () => HeaderSource | undefined;
}

/** What a result needs from its instance: warnings, and what its settings can give. */
export interface ResultHooks {
  readonly warnings: Warnings;
  /** What `visitor` asks for. */
  readonly minimumAssurance: Assurance;
  /** Whether a fully trusted client can be `STRONG` with these settings. */
  readonly strongReachable: boolean;
  /** The proxies that make every client `WEAK` whose request came through them. */
  readonly weakProxies: ReadonlySet<string>;
  /** The address headers that no proxy of these settings reads. */
  readonly unreadHeaders: readonly string[];
  /** The headers that these settings read, those with a secret too, by their `comparableName`. */
  readonly readHeaders: ReadonlySet<string>;
}

function located(data: LocatedData | undefined) {
  if (data === undefined) return undefined;
  const ip = formatAddress(data.ip);
  return Object.freeze({
    ip,
    version: data.ip.version,
    via: data.via,
    assurance: data.assurance,
    infrastructure: data.infrastructure,
  });
}

function publicRecord(
  name: string,
  record: ProxyRecordData | undefined,
): ProxyRecord<string, string> {
  const status = record?.status ?? ProxyStatus.NOT_REACHED;
  return Object.freeze({
    name,
    status,
    assurance: record?.assurance,
    ...(record?.reported === undefined ? {} : { reported: formatAddress(record.reported) }),
    ...(record?.reason === undefined ? {} : { reason: record.reason }),
  });
}

/** How a warning speaks of what the app asked for an address. */
interface Wording {
  /** What the app gets when no address is strong enough. */
  readonly without: string;
  /** How the app accepts a weak one. */
  readonly settle: string;
}
const CLIENT_WITH: Wording = {
  without: 'clientWith({ minimumAssurance: "STRONG" }) returns nothing',
  settle: 'ask for "WEAK"',
};
const VISITOR: Wording = {
  without: "visitor is undefined",
  settle: "write minimumAssurance: Assurance.WEAK in the settings",
};

/** The results with a `client` that a proxy objected to. */
const objectedTo = new WeakSet<object>();

/** The address in `client`, unless a proxy objected to it, because a stranger may have chosen it then. */
export function vouchedIp(result: Pick<ClientAddress, "client">): string | undefined {
  return objectedTo.has(result) ? undefined : result.client?.ip;
}

/** Builds the result object `resolve` returns. Nothing in a request makes one of its methods throw. */
export function makeClientAddress(data: ResultData, hooks: ResultHooks): ClientAddress {
  const client = located(data.client);
  const proxies = Object.freeze(
    data.listed.map((name) => publicRecord(name, data.records.get(name))),
  );
  const anomalies = Object.freeze(
    data.anomalies.map(({ concern, ...anomaly }) =>
      Object.freeze({ ...anomaly, concern: Object.freeze({ ...concern }) }),
    ),
  );
  const stoppedAt = data.stoppedAt === undefined ? undefined : Object.freeze({ ...data.stoppedAt });

  const logFields = () =>
    Object.freeze({
      clientIp: client?.ip,
      clientVia: client?.via,
      clientAssurance: client?.assurance,
      fullyTrusted: data.fullyTrusted,
      infrastructure: client?.infrastructure ?? false,
      stoppedAt,
      anomalies: Object.freeze(anomalies.map((anomaly) => anomaly.code)),
      anomaliesDropped: data.anomaliesDropped,
    });

  const clientAtLeast = (minimum: Assurance, requireFullyTrusted: boolean, wording: Wording) => {
    const { connection } = data;
    const weakPlatform =
      connection.kind === ConnectionKind.PLATFORM && data.treatAsStrong === undefined;
    // Once for each way to ask, because each has a repair of its own.
    const warn = (proxy: string, message: () => string) =>
      hooks.warnings.warnAt(
        `${proxy} ${wording.without}`,
        WarningCode.ASSURANCE_UNREACHABLE,
        message,
      );
    if (minimum === Assurance.STRONG) {
      if (requireFullyTrusted && !hooks.strongReachable)
        warn(
          "",
          () =>
            `hopwalk: no proxy of these settings can give a fully trusted client at STRONG, so ${wording.without} on every request; describeSettings() says what can. If WEAK is enough, as for logs and ordinary rate limits, ${wording.settle}`,
        );
      if (weakPlatform)
        warn(
          "",
          () =>
            `hopwalk: every client on ${connection.name} is WEAK, so ${wording.without} there; ${wording.settle}, or, where the input is built, give treatAsStrong the reason nobody else can call the app's code`,
        );
    }
    if (client === undefined || client.infrastructure) return undefined;
    if (requireFullyTrusted && !data.fullyTrusted) return undefined;
    if (isAtLeast(client.assurance, minimum)) return client;
    if (!requireFullyTrusted || !hooks.strongReachable || weakPlatform) return undefined;
    const weak = proxies.filter(
      ({ status, assurance }) => status === ProxyStatus.TRUSTED && assurance === Assurance.WEAK,
    );
    // A proxy that can never give a STRONG address comes first, since repairing another one wouldn't help.
    const named = weak.findLast(({ name }) => hooks.weakProxies.has(name)) ?? weak.at(-1);
    if (named !== undefined)
      warn(named.name, () =>
        hooks.weakProxies.has(named.name)
          ? `hopwalk: a visitor who comes through "${named.name}" never has a STRONG address with these settings, so ${wording.without} for them. describeSettings() shows which proxy makes it WEAK. If only visitors who come another way should pass, change nothing. Otherwise ${wording.settle}`
          : `hopwalk: a visitor came through "${named.name}", whose trust function made the address WEAK, so ${wording.without} for them. If only visitors with a STRONG address should pass, change nothing. Otherwise ${wording.settle}, or give the function a check that makes it STRONG, such as at.credential`,
      );
    return undefined;
  };

  const result = {
    client,
    connection: Object.freeze(data.connection),
    fullyTrusted: data.fullyTrusted,
    stoppedAt,
    proxies,
    anomalies,
    anomaliesDropped: data.anomaliesDropped,
    at(name: string) {
      const record = publicRecord(name, data.records.get(name));
      return Object.freeze({ ...record, view: data.views.get(name) });
    },
    clientWith(accept: {
      readonly minimumAssurance: Assurance;
      readonly requireFullyTrusted?: boolean | undefined;
    }) {
      try {
        const minimumAssurance = accept?.minimumAssurance;
        const requireFullyTrusted = accept?.requireFullyTrusted !== false;
        if (minimumAssurance !== Assurance.STRONG && minimumAssurance !== Assurance.WEAK) {
          hooks.warnings.warn(
            WarningCode.ASSURANCE_UNREACHABLE,
            "hopwalk: clientWith takes { minimumAssurance: Assurance.STRONG } or { minimumAssurance: Assurance.WEAK } and was given neither, so it returns nothing",
          );
          return undefined;
        }
        return clientAtLeast(minimumAssurance, requireFullyTrusted, CLIENT_WITH);
      } catch {
        return undefined;
      }
    },
    get visitor() {
      return clientAtLeast(hooks.minimumAssurance, true, VISITOR);
    },
    get protocol() {
      const { protocol, missing } = data.protocol;
      if (missing !== undefined)
        hooks.warnings.warnAt(missing.proxy, WarningCode.PROTOCOL_MISSING, missing.message);
      return protocol;
    },
    headersForNextService(headers?: HeadersLike) {
      const { visitor, protocol } = result;
      const found = { ip: visitor?.ip, protocol };
      try {
        return nextHeaders(headers, hooks.readHeaders, found);
      } catch {
        return nextHeaders(undefined, hooks.readHeaders, found);
      }
    },
    rateLimitKey(sizes?: Partial<NetworkSizes>) {
      const ip = vouchedIp(result) ?? data.connection.ip;
      return ipNetwork(ip, rateLimitSizes(sizes, hooks.warnings)) ?? "unknown";
    },
    logFields,
    toJSON: logFields,
    explain(): string {
      try {
        return explain(data, client, proxies, hooks.unreadHeaders);
      } catch {
        return "hopwalk: the result could not be explained";
      }
    },
  };
  // Reading them can warn, so a logger that lists the fields of a result must not come across them.
  Object.defineProperties(result, {
    visitor: { enumerable: false },
    protocol: { enumerable: false },
  });
  if (data.objected) objectedTo.add(result);
  return Object.freeze(result) as unknown as ClientAddress;
}

function describeLocated(entry: ReturnType<typeof located>): string {
  if (entry === undefined) return "none";
  return `${entry.ip} via ${entry.via}, ${entry.assurance}${entry.infrastructure ? ", infrastructure" : ""}`;
}

function describeProtocol({ protocol, source, missing }: ProtocolReading): string[] {
  if (missing !== undefined)
    return [`protocol: none via ${missing.proxy}, because ${missing.cause}`];
  return protocol === undefined ? [] : [`protocol: ${protocol} via ${source}`];
}

function explain(
  data: ResultData,
  client: ReturnType<typeof located>,
  proxies: readonly ProxyRecord<string, string>[],
  unreadHeaders: readonly string[],
): string {
  const lines: string[] = [];
  const connection = data.connection;
  const start = [connection.kind, "name" in connection && connection.name, connection.ip];
  lines.push(
    `connection: ${start.filter(Boolean).join(" ")}${data.treatAsStrong === undefined ? "" : `, treated as strong: ${data.treatAsStrong}`}`,
  );
  for (const { name, status, assurance, reported, reason } of proxies) {
    const times = data.records.get(name)?.times ?? 1;
    const parts = [
      status,
      assurance,
      times > 1 && `${times} in a row`,
      reported && `reported ${reported}`,
      reason !== status && reason && `reason ${reason}`,
    ];
    lines.push(`proxy ${name}: ${parts.filter(Boolean).join(", ")}`);
  }
  lines.push(`client: ${describeLocated(client)}`, ...describeProtocol(data.protocol));
  lines.push(`fully trusted: ${data.fullyTrusted ? "yes" : "no"}`);
  if (data.stoppedAt !== undefined) {
    lines.push(`stopped at: ${data.stoppedAt.proxy}, ${data.stoppedAt.reason}`);
    const link = data.isComplete ? undefined : stopReasonLink(data.stoppedAt.reason);
    if (link !== undefined) lines.push(`see ${link}`);
  }
  for (const anomaly of data.anomalies) {
    const concern = Object.entries(anomaly.concern).map(([kind, value]) => `${kind} ${value}`);
    lines.push(`anomaly: ${anomaly.code}, ${anomaly.class} (${concern.join("")})`);
  }
  if (data.anomaliesDropped > 0) lines.push(`anomalies dropped: ${data.anomaliesDropped}`);
  const reads = data.reads.map((entry) => `read ${entry.what}: ${describeRead(entry)}`);
  lines.push(...new Set(reads));
  const unread = present(unreadHeaders, data.headers());
  if (unread.length > 0)
    lines.push(
      `headers that no setting reads: ${unread.join(", ")}; a visitor can send such headers too`,
    );
  return lines.join("\n");
}

/** Those of the names that the request has; none when its headers can no longer be read. */
function present(names: readonly string[], headers: HeaderSource | undefined): readonly string[] {
  try {
    return names.filter((name) => typeof headers?.get(name) === "string");
  } catch {
    return [];
  }
}

function describeRead({ what, read }: ReadLog): string {
  const because = "because" in read ? `, because ${read.because}` : "";
  if (read.kind === "missing")
    return read.entries === undefined
      ? `missing${because}`
      : `${read.entries.found} of ${read.entries.needed} addresses`;
  const text = `${read.kind}, ${read.length} characters${because}`;
  if (read.kind === "address") return `${text}, ${formatAddress(read.ip)}`;
  return what === FORWARDED && because === ""
    ? `${text}. With header, hopwalk reads a single address there. For entries such as for=203.0.113.7, write reads: { forwarded: 1 }`
    : text;
}
