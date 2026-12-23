import { AnomalyClass, AnomalyCode } from "./anomalies.js";
import { Assurance } from "./assurance.js";
import {
  type ClientAddress,
  makeClientAddress,
  type ResultConnection,
  type ResultHooks,
} from "./client-address.js";
import { ConfigErrorCode, HopwalkConfigError } from "./config-error.js";
import type { Position } from "./define-proxy.js";
import { describeSettings } from "./describe-settings.js";
import { ADDRESS_HEADERS, ENTRY_HEADER_KEYS, ENTRY_HEADERS } from "./headers.js";
import { NO_HOST, readHost } from "./host.js";
import {
  CONNECTION,
  ConnectionKind,
  type HeaderSource,
  type StartConnection,
  UNREADABLE_ADDRESS,
} from "./input.js";
import { formatAddress, type IpBytes } from "./ip-parse.js";
import { MostRequests } from "./most-requests.js";
import { comparableName } from "./next-headers.js";
import { NO_PROTOCOL, readProtocol } from "./protocol.js";
import {
  computeReachability,
  type Reachability,
  strongIsReachable,
  weakProxies,
} from "./reachability.js";
import { RequestState } from "./request-state.js";
import { secretHeaderNames } from "./secret-header.js";
import { proxyDefs, type Settings } from "./settings.js";
import { StopReason } from "./stop-reason.js";
import { walk } from "./walk.js";
import { WarningCode, type Warnings } from "./warnings.js";

/** The engine behind each `Hopwalk` instance. */
const engines = new WeakMap<object, Engine>();

/** The result when the library throws inside itself: no client, `INTERNAL_ERROR`. */
function internalErrorClientAddress(hooks: ResultHooks): ClientAddress {
  return makeClientAddress(
    {
      client: undefined,
      connection: { kind: ConnectionKind.UNREADABLE, ip: undefined },
      treatAsStrong: undefined,
      fullyTrusted: false,
      objected: false,
      stoppedAt: { proxy: CONNECTION, reason: StopReason.INTERNAL_ERROR },
      isComplete: false,
      listed: [],
      records: new Map(),
      views: new Map(),
      anomalies: [
        {
          code: AnomalyCode.INTERNAL_ERROR,
          class: AnomalyClass.INTEGRITY,
          concern: { proxy: CONNECTION },
        },
      ],
      anomaliesDropped: 0,
      reads: [],
      protocol: NO_PROTOCOL,
      host: NO_HOST,
      headers: () => undefined,
    },
    hooks,
  );
}

/** The engine behind a `Hopwalk`; undefined for anything else. */
export function findEngine(value: unknown): Engine | undefined {
  return typeof value === "object" && value !== null ? engines.get(value) : undefined;
}

/** Records the engine behind its instance. */
export function registerEngine(holder: object, engine: Engine): void {
  engines.set(holder, engine);
}

/** The core: resolves requests for checked settings. Each `Hopwalk` holds one. */
export class Engine {
  private readonly hooks: ResultHooks;
  private readonly reachability: Reachability;
  private readonly mostRequests: MostRequests;
  readonly settings: Settings;
  readonly warnings: Warnings;

  constructor(settings: Settings, warnings: Warnings) {
    this.settings = settings;
    this.warnings = warnings;
    this.reachability = computeReachability(settings.positions);
    this.mostRequests = new MostRequests(settings.positions, warnings);
    this.hooks = {
      warnings: this.warnings,
      minimumAssurance: settings.minimumAssurance ?? Assurance.STRONG,
      strongReachable: strongIsReachable(this.reachability),
      weakProxies: weakProxies(settings.positions),
      unreadHeaders: unreadHeaders(settings.positions),
      readHeaders: new Set(
        proxyDefs(settings.positions)
          .flatMap((proxy) => {
            const { headers, values, protocol = [], host = [] } = proxy.reads;
            return [...headers, ...values, ...secretHeaderNames(proxy), protocol, host].flat();
          })
          .map(comparableName),
      ),
      hasHosts: settings.hosts !== undefined,
    };
    if (settings.minimumAssurance === Assurance.STRONG)
      this.requireStrong(
        "minimumAssurance is STRONG",
        "If WEAK is enough, as for logs and ordinary rate limits, write Assurance.WEAK",
      );
  }

  /** Stops the app at start when no visitor can have the `STRONG` address that something asks for. */
  requireStrong(asked: string, settle: string): void {
    const { strongReachable, weakProxies: weak } = this.hooks;
    if (strongReachable) return;
    throw new HopwalkConfigError(
      ConfigErrorCode.MINIMUM_ASSURANCE_UNREACHABLE,
      `${asked}, but no visitor can have a STRONG address with these settings, because of the trust of ${[...weak].join(", ")}. ${settle}. Otherwise give each of them a trust that makes the address STRONG`,
    );
  }

  /**
   * An adapter passes `onUnreadable`, to say in its own words that it got no input. It also keeps the
   * input for as long as the request lives, so the result doesn't.
   */
  resolve(input: unknown, onUnreadable?: () => void): ClientAddress {
    try {
      return this.resolveRequest(input, onUnreadable);
    } catch (error) {
      this.warnings.failed("resolving a request", error);
      return internalErrorClientAddress(this.hooks);
    }
  }

  private resolveRequest(input: unknown, onUnreadable: (() => void) | undefined): ClientAddress {
    const state = new RequestState(input, this.warnings);
    if (state.start.kind === ConnectionKind.UNREADABLE && state.start !== UNREADABLE_ADDRESS) {
      if (onUnreadable) onUnreadable();
      else this.warnUnreadable();
    }
    const walked = walk(this.settings.positions, state);
    this.mostRequests.count(state, walked);
    const { caller, stoppedAt, isComplete } = walked;
    const { anomalies, dropped } = state.anomalies.capped();
    return makeClientAddress(
      {
        client: caller,
        connection: resultConnection(state.start),
        treatAsStrong:
          state.start.kind === ConnectionKind.PLATFORM ? state.start.treatAsStrong : undefined,
        fullyTrusted: walked.fullyTrusted,
        objected: walked.objected,
        stoppedAt,
        isComplete,
        listed: walked.listed,
        records: walked.records,
        views: walked.views,
        anomalies,
        anomaliesDropped: dropped,
        reads: state.reads,
        protocol: readProtocol(state, walked),
        host: readHost(state, walked, this.settings.hosts),
        headers: onUnreadable ? state.headers.weakly() : strongly(state.headers.view),
      },
      this.hooks,
    );
  }

  private warnUnreadable(): void {
    this.warnings.warnAt(
      "resolve",
      WarningCode.INPUT_UNREADABLE,
      () =>
        "hopwalk: resolve() was given something that isn't an input, so there is no visitor. It takes { connection, headers }. connection.kind is one of ConnectionKind, and connection.address is text. If nodeInput() or another function made the input, give that function the request that it is made for",
    );
  }

  describe(): string {
    return describeSettings(this.settings, this.reachability);
  }
}

/** A function of its own, so that it holds the headers and nothing else of the request's state. */
function strongly(headers: HeaderSource): () => HeaderSource {
  return () => headers;
}

/** The address headers that no proxy of the settings declares. */
function unreadHeaders(positions: readonly Position[]): readonly string[] {
  const read = new Set<string>();
  for (const { reads } of proxyDefs(positions)) {
    for (const key of ENTRY_HEADER_KEYS)
      if (reads[key] > 0) read.add(ENTRY_HEADERS[key].toLowerCase());
    for (const header of [...reads.headers, ...reads.values]) read.add(header);
  }
  return ADDRESS_HEADERS.filter((header) => !read.has(header));
}

function resultConnection(start: StartConnection): ResultConnection {
  const text = (ip: IpBytes | undefined) => (ip === undefined ? undefined : formatAddress(ip));
  switch (start.kind) {
    case ConnectionKind.TCP:
    case ConnectionKind.PROXY_PROTOCOL:
      return { kind: start.kind, ip: text(start.ip) };
    case ConnectionKind.PLATFORM:
      return { kind: start.kind, ip: text(start.ip), name: start.name };
    default:
      return { kind: start.kind, ip: undefined };
  }
}
