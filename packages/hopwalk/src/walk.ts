import { type AnomalyClass, AnomalyCode } from "./anomalies.js";
import { Assurance, weakest } from "./assurance.js";
import { callUser } from "./call-user.js";
import type { Position, ProxyDef } from "./define-proxy.js";
import { ENTRY_HEADER_KEYS, ENTRY_HEADERS, SHARED_ADDRESS_HEADERS } from "./headers.js";
import { CONNECTION, ConnectionKind } from "./input.js";
import type { IpBytes } from "./ip-parse.js";
import type { RequiredOption } from "./proxy-spec.js";
import { type ProxyReading, runRead } from "./read-context.js";
import type { RequestState } from "./request-state.js";
import { lacksSecret } from "./secret-header.js";
import { proxyDefs } from "./settings.js";
import { StopReason } from "./stop-reason.js";
import { runCheck } from "./trust-context.js";
import { runView } from "./view-context.js";
import { WarningCode } from "./warnings.js";
import {
  addressesSentShort,
  entriesTooHighMessage,
  missingProxyHeader,
  missingProxyMessage,
} from "./wrong-settings.js";

/** What happened at one proxy of the walk. */
export const ProxyStatus = {
  TRUSTED: "TRUSTED",
  NOT_TRUSTED: "NOT_TRUSTED",
  REPORT_FAILED: "REPORT_FAILED",
  STARTED_AT_PROXY: "STARTED_AT_PROXY",
  NOT_REACHED: "NOT_REACHED",
} as const;
export type ProxyStatus = (typeof ProxyStatus)[keyof typeof ProxyStatus];

/** Whether a failed check at this position is reported. Only exactly `false` from a function makes it not. */
function isRequired(
  required: RequiredOption | undefined,
  state: RequestState,
  name: string,
): boolean {
  if (required === undefined || required === true) return true;
  if (required === false) return false;
  const result = callUser(state, `the required function of ${name}`, () =>
    required(state.requiredInput),
  );
  if (!result.ok) {
    state.raise(AnomalyCode.TRUST_CHECK_ERROR, { proxy: name });
    return true;
  }
  return result.value !== false;
}

interface CallerData {
  readonly ip: IpBytes;
  readonly via: string;
  readonly assurance: Assurance;
  readonly infrastructure: boolean;
}

export interface ProxyRecordData {
  readonly status: ProxyStatus;
  readonly assurance?: Assurance;
  readonly reported?: IpBytes;
  readonly reason?: string;
  /** How many of them the request came through: more than one only for a proxy that repeats. */
  readonly times?: number;
}

export interface WalkSummary {
  readonly caller: CallerData | undefined;
  readonly stoppedAt: { readonly proxy: string; readonly reason: string } | undefined;
  /**
   * Whether the walk got past every proxy. `stoppedAt` then names at most one that isn't required and
   * wasn't used, which is no reason for anything.
   */
  readonly isComplete: boolean;
  readonly records: ReadonlyMap<string, ProxyRecordData>;
  /** The proxies that reported an address, nearest the app first, one that repeats once for each time. */
  readonly used: readonly ProxyDef[];
  /** The names of the way that was taken, in order: each position, and after a `oneOf` its chosen member. */
  readonly listed: readonly string[];
  readonly views: ReadonlyMap<string, unknown>;
  /**
   * True when there is a caller that is not infrastructure, no required proxy failed its check, and no read
   * called `notFullyTrusted`.
   */
  readonly fullyTrusted: boolean;
  /** Whether a read called `notFullyTrusted`, so that a stranger may have chosen the caller's address. */
  readonly objected: boolean;
}

function readsProxyProtocol(position: Position): boolean {
  return position.kind === "proxy"
    ? position.reads.proxyProtocol
    : position.members.some(([first]) => first.reads.proxyProtocol);
}

/** Whether every header this proxy forwards is absent, as on a request the proxy started itself. */
function forwardsNothing(proxy: ProxyDef, state: RequestState): boolean {
  if (proxy.reads.headers.some((header) => state.headers.get(header) !== null)) return false;
  return ENTRY_HEADER_KEYS.every(
    (key) => proxy.reads[key] === 0 || state.headers.get(ENTRY_HEADERS[key].toLowerCase()) === null,
  );
}

/** Whether an address header came that this proxy reads, and that neither the others nor many products write. */
function ownHeaderCame(proxy: ProxyDef, others: readonly ProxyDef[], state: RequestState): boolean {
  const own = proxy.reads.headers.filter(
    (header) =>
      !SHARED_ADDRESS_HEADERS.includes(header) &&
      !others.some(({ reads }) => reads.headers.includes(header)),
  );
  return state.headers.anyCame(own);
}

/**
 * Walks outward from the connection through the proxies, nearest the app first: each proxy is checked,
 * then read, and its report becomes the current address. A proxy that isn't required and whose check says no
 * wasn't used, and the next one is checked with the same address. One that repeats is read again while it
 * reports an address of its own ranges. Any other failed check stops the walk with the current address as
 * the caller; a trusted proxy without a valid report leaves no caller; a request that a proxy started
 * itself, its health check, makes its address the caller, as infrastructure. Never throws.
 */
export function walk(positions: readonly Position[], state: RequestState): WalkSummary {
  const records = new Map<string, ProxyRecordData>();
  const listed: string[] = [];
  const used: ProxyDef[] = [];
  const views = new Map<string, unknown>();
  let notFullyTrusted = false;
  let objected = false;
  const result = (
    caller: CallerData | undefined,
    stoppedAt: WalkSummary["stoppedAt"],
    isComplete = false,
  ): WalkSummary => {
    const fullyTrusted = caller !== undefined && !caller.infrastructure && !notFullyTrusted;
    return { caller, stoppedAt, isComplete, records, used, listed, views, fullyTrusted, objected };
  };
  const internalError = (proxy: string): WalkSummary => {
    state.raise(AnomalyCode.INTERNAL_ERROR, { proxy });
    return result(undefined, { proxy, reason: StopReason.INTERNAL_ERROR });
  };
  let at: string = CONNECTION;
  /** The proxies of each position that isn't required and whose check said no. */
  const unused: ProxyDef[] = [];
  /** Those that the request came through, and the required one that it didn't come through. */
  const expected: ProxyDef[] = [];
  try {
    const summary = walkProxies();
    // Only the whole walk shows whether another proxy wrote the header.
    for (const proxy of unused)
      if (ownHeaderCame(proxy, expected, state))
        state.raise(AnomalyCode.HEADER_WITHOUT_ITS_PROXY, { proxy: proxy.name });
    return summary;
  } catch (error) {
    state.warnings.failed("resolving a request", error);
    return internalError(at);
  }

  function walkProxies(): WalkSummary {
    const { start } = state;
    if (start.kind === ConnectionKind.UNREADABLE) return internalError(CONNECTION);
    const startIp = start.kind === ConnectionKind.UNIX_SOCKET ? undefined : start.ip;
    const startAssurance =
      start.kind === ConnectionKind.PLATFORM && start.treatAsStrong === undefined
        ? Assurance.WEAK
        : Assurance.STRONG;
    const proxyHeaderUnread = (): WalkSummary => {
      state.raise(AnomalyCode.PROXY_HEADER_UNREAD, { proxy: CONNECTION });
      return result(undefined, {
        proxy: CONNECTION,
        reason: startIp === undefined ? StopReason.NO_CONNECTION : StopReason.NOT_TRUSTED,
      });
    };
    const first = positions[0];
    if (
      start.kind === ConnectionKind.PROXY_PROTOCOL &&
      (first === undefined || !readsProxyProtocol(first))
    )
      return proxyHeaderUnread();
    let current: { ip: IpBytes | undefined; via: string; infrastructure: boolean } = {
      ip: startIp,
      via: CONNECTION,
      infrastructure: false,
    };
    /** The connection's address, and each one that a proxy reported. */
    const known: IpBytes[] = startIp === undefined ? [] : [startIp];
    /** The proxy that reported the current address. */
    let reporter: ProxyDef | undefined;
    let path: Assurance = startAssurance;
    /** Whether no proxy was used yet, so that the current address is the connection's. */
    let isFirst = true;
    /** The last position that wasn't used since the last one that was. */
    let skipped: { readonly proxy: string; readonly reason: string } | undefined;
    const callerNow = (): CallerData | undefined => {
      const { ip, via, infrastructure } = current;
      if (ip === undefined) return undefined;
      const shownBy =
        infrastructure || notFullyTrusted ? undefined : missingProxyHeader(ip, known, state);
      if (shownBy === undefined) return { ip, via, assurance: path, infrastructure };
      state.warnings.warnAt(via, WarningCode.PROXY_NOT_IN_SETTINGS, () =>
        missingProxyMessage(ip, reporter, shownBy),
      );
      return { ip, via, assurance: Assurance.WEAK, infrastructure };
    };
    /**
     * The end of the walk, or undefined when it goes on because the proxy isn't required. `hasAnswer` is
     * false when a check broke, so that nobody knows whether this is the proxy.
     */
    const checkFailed = (
      position: Position,
      reason: string,
      rejected: readonly ProxyDef[],
      hasAnswer: boolean,
    ): WalkSummary | undefined => {
      const { name } = position;
      // Skipping a proxy that nobody could check would give its own address as a visitor's.
      const mustCome = !hasAnswer || lacksSecret(position);
      const required = position.required === false ? mustCome : position.required;
      records.set(name, { status: ProxyStatus.NOT_TRUSTED, reason });
      if (!isRequired(required, state, name)) {
        unused.push(...rejected);
        skipped = { proxy: name, reason };
        return undefined;
      }
      if (isFirst && startIp === undefined) {
        // Nothing reached the proxy, so no bypass is reported.
        return result(undefined, { proxy: CONNECTION, reason: StopReason.NO_CONNECTION });
      }
      expected.push(...proxyDefs([position]));
      state.raise(AnomalyCode.REQUIRED_PROXY_NOT_TRUSTED, { proxy: name });
      notFullyTrusted = true;
      return result(callerNow(), { proxy: name, reason });
    };

    const way = [...positions];
    for (const [index, position] of way.entries()) {
      at = position.name;
      listed.push(position.name);
      let proxy: ProxyDef;
      let assurance: Assurance;
      if (position.kind === "one-of") {
        const passed: {
          member: ProxyDef;
          further: readonly Position[];
          assurance: Assurance;
          pending: readonly { code: string; class: AnomalyClass }[];
        }[] = [];
        const rejected: ProxyDef[] = [];
        let hasAnswer = true;
        for (const list of position.members) {
          const [member, ...further] = list;
          at = member.name;
          const outcome = runCheck({ state, def: member, address: current.ip, isFirst });
          if (outcome.kind === "trusted") {
            const { assurance: found, pending } = outcome;
            passed.push({ member, further, assurance: found, pending });
            continue;
          }
          if (outcome.kind === "failed") {
            state.raise(AnomalyCode.TRUST_CHECK_ERROR, { proxy: member.name });
            hasAnswer = false;
          } else rejected.push(...proxyDefs(list));
          records.set(member.name, {
            status: ProxyStatus.NOT_TRUSTED,
            reason: outcome.kind === "rejected" ? outcome.reason : StopReason.NOT_TRUSTED,
          });
        }
        at = position.name;
        const [chosen] = passed;
        if (chosen === undefined) {
          const end = checkFailed(position, StopReason.NOT_TRUSTED, rejected, hasAnswer);
          if (end !== undefined) return end;
          continue;
        }
        if (passed.length > 1) {
          state.raise(AnomalyCode.AMBIGUOUS_PROXY, { proxy: position.name });
          const ambiguous = { status: ProxyStatus.NOT_TRUSTED, reason: StopReason.AMBIGUOUS_PROXY };
          for (const { member } of passed) records.set(member.name, ambiguous);
          records.set(position.name, ambiguous);
          return result(undefined, { proxy: position.name, reason: StopReason.AMBIGUOUS_PROXY });
        }
        proxy = chosen.member;
        assurance = chosen.assurance;
        for (const anomaly of chosen.pending)
          state.raiseWith(anomaly.code, anomaly.class, { proxy: proxy.name });
        listed.push(proxy.name);
        views.set(position.name, Object.freeze({ chosen: proxy.name }));
        // The loop reads the list as it goes, so what is further out on the chosen way comes next.
        way.splice(index + 1, 0, ...chosen.further);
      } else {
        const outcome = runCheck({ state, def: position, address: current.ip, isFirst });
        for (const anomaly of outcome.pending)
          state.raiseWith(anomaly.code, anomaly.class, { proxy: position.name });
        if (outcome.kind === "failed")
          state.raise(AnomalyCode.TRUST_CHECK_ERROR, { proxy: position.name });
        if (outcome.kind !== "trusted") {
          const end =
            outcome.kind === "rejected"
              ? checkFailed(position, outcome.reason, [position], true)
              : checkFailed(position, StopReason.NOT_TRUSTED, [], false);
          if (end !== undefined) return end;
          continue;
        }
        proxy = position;
        assurance = outcome.assurance;
      }
      // Only the machine that connects can have written a PROXY header, and this one doesn't.
      if (isFirst && start.kind === ConnectionKind.PROXY_PROTOCOL && !proxy.reads.proxyProtocol)
        return proxyHeaderUnread();
      at = proxy.name;
      expected.push(proxy);
      skipped = undefined;
      path = weakest(path, assurance);
      const setRecord = (record: ProxyRecordData) => {
        records.set(proxy.name, record);
        if (position.kind === "one-of") records.set(position.name, record);
      };

      if (
        isFirst &&
        proxy.healthCheck !== undefined &&
        state.headers.get("user-agent") === proxy.healthCheck.userAgent &&
        forwardsNothing(proxy, state)
      ) {
        setRecord({
          status: ProxyStatus.STARTED_AT_PROXY,
          assurance,
          reason: StopReason.STARTED_AT_PROXY,
        });
        state.raise(AnomalyCode.STARTED_AT_PROXY, { proxy: proxy.name });
        const caller =
          startIp === undefined
            ? undefined
            : { ip: startIp, via: CONNECTION, assurance: startAssurance, infrastructure: true };
        return result(caller, { proxy: proxy.name, reason: StopReason.STARTED_AT_PROXY });
      }

      const env = { state, def: proxy, address: current.ip, isFirst };
      const cursorBefore = state.cursors.forwardedFor;
      const readNext = (): ProxyReading => {
        const next = runRead(env);
        for (const anomaly of next.pending)
          state.raiseWith(anomaly.code, anomaly.class, { proxy: proxy.name });
        if (next.kind !== "report") return next;
        if (next.notFullyTrusted) {
          notFullyTrusted = true;
          objected = true;
        }
        for (const key of ENTRY_HEADER_KEYS) state.cursors[key] += proxy.reads[key];
        known.push(next.ip);
        used.push(proxy);
        return next;
      };
      let read = readNext();
      let times = 1;
      while (read.kind === "report" && read.isOneMore) {
        read = readNext();
        times += 1;
      }
      if (read.kind !== "report") {
        const reason = read.kind === "stopped" ? read.reason : StopReason.REPORT_INVALID;
        if (read.kind === "failed")
          state.raise(AnomalyCode.TRUST_CHECK_ERROR, { proxy: proxy.name });
        state.raise(
          reason === StopReason.REPORT_MISSING
            ? AnomalyCode.REPORT_MISSING
            : AnomalyCode.REPORT_INVALID,
          { proxy: proxy.name },
        );
        const sent =
          reason === StopReason.REPORT_MISSING ? addressesSentShort(proxy, state) : undefined;
        if (sent !== undefined)
          state.warnings.warnAt(proxy.name, WarningCode.FORWARDED_FOR_TOO_HIGH, () =>
            entriesTooHighMessage(proxy, sent),
          );
        setRecord({ status: ProxyStatus.REPORT_FAILED, assurance, reason, times });
        return result(undefined, { proxy: proxy.name, reason });
      }
      setRecord({ status: ProxyStatus.TRUSTED, assurance, reported: read.ip, times });
      current = { ip: read.ip, via: proxy.name, infrastructure: read.infrastructure };
      reporter = proxy;
      isFirst = false;
      const view = runView(env, read.ip, cursorBefore);
      if ("failed" in view) state.raise(AnomalyCode.TRUST_CHECK_ERROR, { proxy: proxy.name });
      else if (view.value !== undefined) views.set(proxy.name, view.value);
    }
    at = CONNECTION;
    if (current.ip === undefined) {
      return result(undefined, { proxy: CONNECTION, reason: StopReason.NO_CONNECTION });
    }
    return result(callerNow(), skipped, true);
  }
}
