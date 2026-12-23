import {
  type AnomalyClass,
  AnomalySink,
  type ConcernData,
  CoreAnomalyClasses,
} from "./anomalies.js";
import { Forwarded } from "./forwarded.js";
import {
  type EntryHeader,
  type EntryList,
  FORWARDED,
  FORWARDED_FOR,
  ForwardedFor,
  RequestHeaders,
  type SingleRead,
} from "./headers.js";
import {
  type Connection,
  ConnectionKind,
  type HopwalkInput,
  type Protocol,
  type StartConnection,
  startConnection,
  type TrustConnection,
  unreadableInput,
} from "./input.js";
import { formatAddress, type IpBytes } from "./ip-parse.js";
import type { Warnings } from "./warnings.js";

/** One read, for `explain()`: never the raw value. */
export interface ReadLog {
  /** The header's name, or `by the code of` the proxy that found the address itself. */
  readonly what: string;
  readonly read: SingleRead;
}

/** The reading state of one request, shared by the walk and every user function. */
export class RequestState {
  readonly headers: RequestHeaders;
  /** The protocol of the app's own connection. */
  readonly protocol: Protocol | undefined;
  readonly start: StartConnection;
  readonly publicConnection: Connection;
  /** What a proxy's check sees: the connection without the PROXY protocol source. */
  readonly checkConnection: TrustConnection;
  /** What user functions receive: the memoised headers, and the request when there is one. */
  readonly userInput: HopwalkInput;
  /** What a `required` function receives: never the request. */
  readonly requiredInput: HopwalkInput;
  readonly anomalies = new AnomalySink();
  readonly reads: ReadLog[] = [];
  /** The entries passed so far, from the right: those a platform appended, then each proxy's. */
  readonly cursors: Record<EntryHeader, number>;
  /** Where a mistake in the settings and an error of a user function are reported. */
  readonly warnings: Warnings;
  private forwardedForEntries: ForwardedFor | undefined;
  private forwardedEntries: Forwarded | undefined;

  constructor(input: unknown, warnings: Warnings) {
    this.warnings = warnings;
    const { connection, headers, request, protocol } = (
      typeof input === "object" && input !== null ? input : {}
    ) as {
      connection?: unknown;
      headers?: unknown;
      request?: unknown;
      protocol?: unknown;
    };
    this.protocol = protocol === "http" || protocol === "https" ? protocol : undefined;
    this.start = startConnection(connection);
    this.cursors = {
      forwardedFor: this.start.kind === ConnectionKind.PLATFORM ? this.start.forwardedFor : 0,
      forwarded: 0,
    };
    this.headers = new RequestHeaders(headers);
    this.publicConnection = Object.freeze(publicConnection(this.start));
    this.checkConnection =
      this.start.kind === ConnectionKind.PROXY_PROTOCOL
        ? Object.freeze({
            kind: this.start.kind,
            ...(this.start.ip === undefined ? {} : { address: formatAddress(this.start.ip) }),
          })
        : this.publicConnection;
    this.requiredInput = Object.freeze({
      connection: this.publicConnection,
      headers: this.headers.view,
      protocol: this.protocol,
    });
    this.userInput =
      request === undefined
        ? this.requiredInput
        : (Object.freeze({ ...this.requiredInput, request }) as HopwalkInput);
  }

  forwardedFor(): ForwardedFor {
    this.forwardedForEntries ??= new ForwardedFor(this.headers.get(FORWARDED_FOR));
    return this.forwardedForEntries;
  }

  forwarded(): Forwarded {
    if (this.forwardedEntries === undefined) {
      const raw = this.headers.get(FORWARDED);
      this.forwardedEntries = new Forwarded(raw, raw === null ? null : this.headers.get("host"));
    }
    return this.forwardedEntries;
  }

  entries(key: EntryHeader): EntryList {
    return key === "forwarded" ? this.forwarded() : this.forwardedFor();
  }

  /** Raises a core anomaly. */
  raise(code: keyof typeof CoreAnomalyClasses, concern: ConcernData): void {
    this.anomalies.add(code, CoreAnomalyClasses[code], concern);
  }

  raiseWith(code: string, anomalyClass: AnomalyClass, concern: ConcernData): void {
    this.anomalies.add(code, anomalyClass, concern);
  }

  logRead(what: string, read: SingleRead): void {
    this.reads.push({ what, read });
  }

  throwIfHeadersFailed(): void {
    if (this.headers.failure !== undefined) throw this.headers.failure;
  }
}

function publicConnection(start: StartConnection): Connection {
  const address = (ip: IpBytes | undefined) =>
    ip === undefined ? {} : { address: formatAddress(ip) };
  switch (start.kind) {
    case ConnectionKind.TCP:
      return { kind: start.kind, ...address(start.ip) };
    case ConnectionKind.UNIX_SOCKET:
      return { kind: start.kind };
    case ConnectionKind.PROXY_PROTOCOL:
      return { kind: start.kind, ...address(start.ip), source: start.source };
    case ConnectionKind.PLATFORM:
      return {
        kind: start.kind,
        name: start.name,
        ...address(start.ip),
        ...(start.treatAsStrong === undefined ? {} : { treatAsStrong: start.treatAsStrong }),
        ...(start.forwardedFor === 0 ? {} : { forwardedFor: start.forwardedFor }),
      };
    case ConnectionKind.UNREADABLE:
      return unreadableInput().connection;
  }
}
