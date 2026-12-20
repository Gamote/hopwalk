import { AnomalyClass, AnomalyCode } from "./anomalies.js";
import {
  type ClientAddress,
  makeClientAddress,
  type ResultConnection,
  type ResultHooks,
} from "./client-address.js";
import { describeSettings } from "./describe-settings.js";
import { CONNECTION, ConnectionKind, type StartConnection } from "./input.js";
import { formatAddress, type IpBytes } from "./ip-parse.js";
import { computeReachability, type Reachability, strongIsReachable } from "./reachability.js";
import { RequestState } from "./request-state.js";
import type { Settings } from "./settings.js";
import { StopReason } from "./stop-reason.js";
import { walk } from "./walk.js";
import type { Warnings } from "./warnings.js";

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
      stoppedAt: { proxy: CONNECTION, reason: StopReason.INTERNAL_ERROR },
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
  readonly settings: Settings;
  readonly warnings: Warnings;

  constructor(settings: Settings, warnings: Warnings) {
    this.settings = settings;
    this.warnings = warnings;
    this.reachability = computeReachability(settings.positions);
    this.hooks = {
      warn: (code, message) => this.warnings.warn(code, message),
      strongReachable: strongIsReachable(this.reachability),
    };
  }

  resolve(input: unknown): ClientAddress {
    try {
      return this.resolveRequest(input);
    } catch (error) {
      this.warnings.failed("resolving a request", error);
      return internalErrorClientAddress(this.hooks);
    }
  }

  private resolveRequest(input: unknown): ClientAddress {
    const state = new RequestState(input, (what, error) => this.warnings.failed(what, error));
    const walked = walk(this.settings.positions, state);
    const { caller, stoppedAt } = walked;
    const { anomalies, dropped } = state.anomalies.capped();
    return makeClientAddress(
      {
        client: caller,
        connection: resultConnection(state.start),
        treatAsStrong:
          state.start.kind === ConnectionKind.PLATFORM ? state.start.treatAsStrong : undefined,
        fullyTrusted: walked.fullyTrusted,
        stoppedAt,
        listed: walked.listed,
        records: walked.records,
        views: walked.views,
        anomalies,
        anomaliesDropped: dropped,
        reads: state.reads,
      },
      this.hooks,
    );
  }

  describe(): string {
    return describeSettings(this.settings, this.reachability);
  }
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
