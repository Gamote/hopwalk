import { findPosition } from "../src/define-proxy.js";
import { ConnectionKind, type HeaderSource } from "../src/input.js";
import { formatAddress } from "../src/ip-parse.js";
import { RequestState } from "../src/request-state.js";
import { walk } from "../src/walk.js";
import { Warnings } from "../src/warnings.js";

/** Headers from a record whose array values are lines, joined as Fetch joins them; names without regard to case. */
export function headersOf(
  record: Readonly<Record<string, string | readonly string[]>> = {},
): HeaderSource {
  const lower = new Map(
    Object.entries(record).map(([name, value]) => [
      name.toLowerCase(),
      typeof value === "string" ? value : value.join(", "),
    ]),
  );
  return { get: (name) => lower.get(name.toLowerCase()) ?? null };
}

export interface WalkInput {
  readonly connection: unknown;
  readonly headers?: Readonly<Record<string, string | readonly string[]>> | HeaderSource;
  readonly request?: unknown;
}

/** Walks the proxies for one input and returns the outcome with addresses as text, for assertions. */
export function walkThrough(proxies: readonly unknown[], input: WalkInput) {
  const positions = proxies.map((proxy) => {
    const position = findPosition(proxy);
    if (position === undefined) throw new Error("not a proxy");
    return position;
  });
  const headers =
    input.headers === undefined
      ? headersOf()
      : "get" in input.headers
        ? (input.headers as HeaderSource)
        : headersOf(input.headers as Record<string, string>);
  const warned: string[] = [];
  const state = new RequestState(
    { connection: input.connection, headers, request: input.request },
    new Warnings(({ code }) => void warned.push(code)),
  );
  const outcome = walk(positions, state);
  const caller =
    outcome.caller === undefined
      ? undefined
      : {
          ip: formatAddress(outcome.caller.ip),
          via: outcome.caller.via,
          assurance: outcome.caller.assurance,
          infrastructure: outcome.caller.infrastructure,
        };
  const records = Object.fromEntries(
    [...outcome.records].map(([name, record]) => [
      name,
      {
        ...record,
        reported: record.reported === undefined ? undefined : formatAddress(record.reported),
      },
    ]),
  );
  return {
    caller,
    stoppedAt: outcome.stoppedAt,
    records,
    listed: outcome.listed,
    views: Object.fromEntries(outcome.views),
    fullyTrusted: outcome.fullyTrusted,
    codes: state.anomalies.all().map((anomaly) => anomaly.code),
    anomalies: state.anomalies.all(),
    cursor: state.cursors.forwardedFor,
    warned,
  };
}

export const tcp = (address: string) => ({ kind: ConnectionKind.TCP, address }) as const;
