import { AnomalyClass, AnomalyCode } from "./anomalies.js";
import { Call, callUser, type Pending, type ProxyEnv } from "./call-user.js";
import {
  ENTRY_HEADERS,
  type EntryHeader,
  FORWARDED,
  FORWARDED_FOR,
  readAddress,
  readSingle,
  type SingleRead,
} from "./headers.js";
import { ConnectionKind } from "./input.js";
import { formatAddress, type IpBytes, parseAddress } from "./ip-parse.js";
import { setContains } from "./ip-ranges.js";
import { AddressSource, allowedFrom } from "./ip-special.js";
import { StopReason } from "./stop-reason.js";

declare const REPORT_BRAND: unique symbol;

/** A read's outcome, made only by the read context; it counts only in the call whose context made it. */
export interface Report {
  readonly [REPORT_BRAND]: true;
}
/** A report that also shows its parsed address. */
export interface ShownReport extends Report {
  readonly address: string | undefined;
}

/** The codes of a proxy's registry whose class is integrity. */
export type IntegrityCodes<C> = {
  [K in keyof C]: C[K] extends typeof AnomalyClass.INTEGRITY ? K : never;
}[keyof C] &
  string;

/** The context a proxy's `read` receives. Every name must be declared in `reads`. */
export interface ReadContext<
  H extends string,
  V extends string,
  Codes extends string,
  Reasons extends string,
  F extends number,
  P extends boolean,
  Integrity extends string = Codes,
  E extends number = never,
> {
  /** The declared header as one address; a missing, repeated or invalid value gives a report that stops the walk. */
  header(name: H, options?: { readonly allowPort?: boolean }): ShownReport;
  /** The leftmost of the next `entries` X-Forwarded-For entries this proxy appended; moves the cursor by `entries`. */
  forwardedFor(entries: F, options?: { readonly allowPort?: boolean }): ShownReport;
  /** The same for the entries that this proxy added to the standard `Forwarded` header. A port is dropped. */
  forwarded(entries: E): ShownReport;
  /**
   * An address that your own code found in a declared header, such as one inside a JSON text. Text that is
   * not exactly one address, or `undefined`, gives a report that stops the walk. Not for a proxy that repeats.
   */
  report(address: string | undefined, options?: { readonly allowPort?: boolean }): ShownReport;
  /** A declared header parsed without reporting it; undefined when missing, repeated or invalid. */
  parsed(name: H): string | undefined;
  /** `forwardedFor` without reporting: moves the cursor the same way. */
  parsedForwardedFor(entries: F): string | undefined;
  /** The PROXY protocol source as the report; only for a proxy that declares `proxyProtocol`. */
  proxySource: P extends true ? () => ShownReport : never;
  /** A declared header's text, or undefined when absent. */
  value(name: H | V): string | undefined;
  /** The same report, tagged as an address that belongs to infrastructure, not a person. */
  infrastructure(report: ShownReport): Report;
  /** Raises a registered integrity code that also makes the result not fully trusted. */
  notFullyTrusted(code: Integrity): void;
  anomaly(code: Codes): void;
  /** Stops the walk with a declared reason, `REPORT_MISSING` or `REPORT_INVALID`: the result has no client. */
  stop(
    reason: Reasons | typeof StopReason.REPORT_MISSING | typeof StopReason.REPORT_INVALID,
  ): Report;
}

type ReportInfo =
  | {
      readonly kind: "address";
      readonly ip: IpBytes;
      readonly infrastructure: boolean;
      readonly isOneMore: boolean;
    }
  | { readonly kind: "stop"; readonly reason: string };

export type ProxyReading =
  | {
      readonly kind: "report";
      readonly ip: IpBytes;
      readonly infrastructure: boolean;
      readonly notFullyTrusted: boolean;
      /** The address is that of one more proxy of the same kind, since this one repeats. */
      readonly isOneMore: boolean;
      readonly pending: readonly Pending[];
    }
  | { readonly kind: "stopped"; readonly reason: string; readonly pending: readonly Pending[] }
  | { readonly kind: "failed"; readonly pending: readonly Pending[] };

/** Runs a proxy's read. The walk moves the cursors by the declared entries afterwards. */
export function runRead(env: ProxyEnv): ProxyReading {
  const call: Call = new Call(env, "read");
  const reports = new WeakMap<object, ReportInfo>();
  const { state, def } = env;
  const consumed: Record<EntryHeader, number> = { forwardedFor: 0, forwarded: 0 };
  let notFullyTrusted = false;
  const source =
    def.edge !== undefined && !def.edge.allowPrivate ? AddressSource.EDGE : AddressSource.PROXY;
  const report = (info: ReportInfo, shown: IpBytes | undefined): ShownReport => {
    const made = Object.freeze({
      address: shown === undefined ? undefined : formatAddress(shown),
    }) as ShownReport;
    reports.set(made, info);
    return made;
  };
  const addressReport = (ip: IpBytes): ShownReport => {
    const isOneMore = def.repeats !== undefined && setContains(def.repeats, ip);
    // What an edge may not report is the visitor's address, not that of the next proxy.
    return allowedFrom(ip, isOneMore ? AddressSource.PROXY : source)
      ? report({ kind: "address", ip, infrastructure: false, isOneMore }, ip)
      : report({ kind: "stop", reason: StopReason.REPORT_INVALID }, ip);
  };
  const fromRead = (read: SingleRead, header: string): ShownReport => {
    state.logRead(header, read);
    switch (read.kind) {
      case "missing":
        return report({ kind: "stop", reason: StopReason.REPORT_MISSING }, undefined);
      case "duplicate":
        state.raise(AnomalyCode.DUPLICATE_HEADER, { header });
        return report({ kind: "stop", reason: StopReason.REPORT_INVALID }, undefined);
      case "invalid":
        return report({ kind: "stop", reason: StopReason.REPORT_INVALID }, undefined);
      case "address":
        return addressReport(read.ip);
    }
  };
  const take = (key: EntryHeader, entries: unknown): number => {
    if (
      typeof entries !== "number" ||
      !Number.isInteger(entries) ||
      entries < 1 ||
      consumed[key] + entries > def.reads[key]
    ) {
      call.violate(`${ENTRY_HEADERS[key]} read past the ${def.reads[key]} entries declared`);
    }
    const index = state.cursors[key] + consumed[key] + entries - 1;
    consumed[key] += entries;
    return index;
  };
  const context: ReadContext<string, string, string, string, number, boolean, string, number> = {
    header(name: string, options?: { readonly allowPort?: boolean }): ShownReport {
      const header = call.header(name, false);
      return fromRead(
        readSingle(state.headers.get(header), { allowPort: options?.allowPort === true }),
        header,
      );
    },
    forwardedFor(entries: number, options?: { readonly allowPort?: boolean }): ShownReport {
      const index = take("forwardedFor", entries);
      return fromRead(
        state.forwardedFor().read(index, { allowPort: options?.allowPort === true }),
        FORWARDED_FOR,
      );
    },
    forwarded(entries: number): ShownReport {
      return fromRead(state.forwarded().read(take("forwarded", entries)), FORWARDED);
    },
    report(address: string | undefined, options?: { readonly allowPort?: boolean }): ShownReport {
      // The code would find the same address for each of them, so the walk would never get past the first.
      if (def.repeats !== undefined)
        call.violate(
          "a proxy that repeats reads its address with at.forwardedFor(1), not at.report",
        );
      if (address !== undefined && typeof address !== "string")
        call.violate("at.report takes the address as text, or undefined when there is none");
      return fromRead(
        address === undefined
          ? { kind: "missing" }
          : readAddress(address, { allowPort: options?.allowPort === true }),
        `by the code of ${def.name}`,
      );
    },
    parsed(name: string): string | undefined {
      const header = call.header(name, false);
      const read = readSingle(state.headers.get(header));
      state.logRead(header, read);
      if (read.kind === "duplicate") state.raise(AnomalyCode.DUPLICATE_HEADER, { header });
      return read.kind === "address" ? formatAddress(read.ip) : undefined;
    },
    parsedForwardedFor(entries: number): string | undefined {
      const read = state.forwardedFor().read(take("forwardedFor", entries));
      state.logRead(FORWARDED_FOR, read);
      return read.kind === "address" ? formatAddress(read.ip) : undefined;
    },
    proxySource(): ShownReport {
      if (!def.reads.proxyProtocol) call.violate("proxySource without proxyProtocol in reads");
      if (state.start.kind !== ConnectionKind.PROXY_PROTOCOL)
        return report({ kind: "stop", reason: StopReason.REPORT_MISSING }, undefined);
      const ip = parseAddress(state.start.source);
      if (ip === undefined)
        return report({ kind: "stop", reason: StopReason.REPORT_INVALID }, undefined);
      return addressReport(ip);
    },
    value(name: string): string | undefined {
      return state.headers.get(call.header(name, true)) ?? undefined;
    },
    infrastructure(shown: ShownReport): Report {
      const info: ReportInfo | undefined = reports.get(shown);
      if (info === undefined)
        return call.violate("infrastructure takes a report made by this read");
      if (info.kind !== "address") return shown;
      const tagged = Object.freeze({ address: shown.address }) as ShownReport;
      reports.set(tagged, { ...info, infrastructure: true });
      return tagged;
    },
    notFullyTrusted(code: string): void {
      if (def.anomalies.get(code) !== AnomalyClass.INTEGRITY)
        call.violate(`notFullyTrusted takes a registered integrity code, not ${code}`);
      call.anomaly(code);
      notFullyTrusted = true;
    },
    anomaly(code: string): void {
      call.anomaly(code);
    },
    stop(reason: string): Report {
      if (
        reason !== StopReason.REPORT_MISSING &&
        reason !== StopReason.REPORT_INVALID &&
        !def.reasons.has(reason)
      ) {
        call.violate(`the reason ${reason} is not declared`);
      }
      return report({ kind: "stop", reason }, undefined);
    },
  };

  const result = callUser(state, call.what, () => def.read(context));
  if (!result.ok || call.violation) return { kind: "failed", pending: call.pending };
  const info =
    typeof result.value === "object" && result.value !== null
      ? reports.get(result.value)
      : undefined;
  if (info === undefined) {
    call.wrongValue("a report made in this call, such as at.header(name)");
    return { kind: "failed", pending: call.pending };
  }
  if (info.kind === "stop") return { kind: "stopped", reason: info.reason, pending: call.pending };
  return {
    kind: "report",
    ip: info.ip,
    infrastructure: info.infrastructure,
    notFullyTrusted,
    isOneMore: info.isOneMore,
    pending: call.pending,
  };
}
