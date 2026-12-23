import { Call, callUser } from "./call-user.js";
import type { ProxyDef } from "./define-proxy.js";
import { CONNECTION, ConnectionKind, type Protocol } from "./input.js";
import type { RequestState } from "./request-state.js";
import type { WalkSummary } from "./walk.js";

/** What a request says about the protocol that its client used. */
export interface ProtocolReading {
  readonly protocol: Protocol | undefined;
  /** For `explain()`: who said it, and in which header. */
  readonly source?: string;
  /** Set when the proxy that should say it didn't. */
  readonly missing?: {
    readonly proxy: string;
    /** In a few words, for `explain()`. */
    readonly cause: string;
    /** Writes the text of `PROTOCOL_MISSING`. */
    readonly message: () => string;
  };
}

export const NO_PROTOCOL: ProtocolReading = Object.freeze({ protocol: undefined });

/** Traefik writes `ws` and `wss` for a WebSocket request. */
const PROTOCOLS: ReadonlyMap<string, Protocol> = new Map([
  ["http", "http"],
  ["ws", "http"],
  ["https", "https"],
  ["wss", "https"],
]);

/**
 * Reads the protocol of the client a walk ended at: from the proxy that reported the client, which is the
 * one it connected to, or from the app's own connection when no proxy did. It never changes what the walk
 * found, whatever the header holds and even when it can't be read.
 */
export function readProtocol(state: RequestState, { caller, used }: WalkSummary): ProtocolReading {
  if (caller === undefined) return NO_PROTOCOL;
  const outermost = used.at(-1);
  if (outermost === undefined) return { protocol: state.protocol, source: CONNECTION };
  const { name, reads, protocol } = outermost;
  if (protocol !== undefined) {
    const headers: string[] = [];
    const found = callProtocol(state, outermost, protocol, used.length === 1, headers);
    return reading(state, name, headers, found);
  }
  if (saysProtocolThere(outermost)) return protocolInForwarded(state, used, name);
  if (reads.protocol === undefined) return NO_PROTOCOL;
  return (
    overwritten(state, outermost, used.slice(0, -1), reads.protocol) ??
    reading(state, name, [reads.protocol], headerText(state, reads.protocol))
  );
}

/** Whether the protocol comes from the proxy's own entry in `Forwarded`, since nothing else names it. */
export function saysProtocolThere({ reads, protocol }: ProxyDef): boolean {
  return reads.forwarded > 0 && reads.protocol === undefined && protocol === undefined;
}

/** `proto` in the entry from which the client's address came. */
function protocolInForwarded(
  state: RequestState,
  used: readonly ProxyDef[],
  name: string,
): ProtocolReading {
  const entries = used.reduce((sum, { reads }) => sum + reads.forwarded, 0);
  let text: string | undefined;
  try {
    text = state.forwarded().value(entries - 1, "proto");
  } catch {
    return noProtocol(name, "Forwarded can't be read");
  }
  const protocol = PROTOCOLS.get(text?.toLowerCase() ?? "");
  if (protocol !== undefined) return { protocol, source: `${name}, from proto in forwarded` };
  return noProtocol(
    name,
    text === undefined ? "its entry in Forwarded has no proto" : "proto in Forwarded says neither",
    `. Let "${name}" write it there, or name the header that it writes as protocol`,
  );
}

/** The text that should be a protocol, or why nobody could get it. */
type Found = { readonly text: string | null | undefined } | { readonly problem: string };

function headerText(state: RequestState, header: string): Found {
  try {
    return { text: state.headers.get(header) };
  } catch {
    return { problem: `${header} can't be read` };
  }
}

/** Calls the `protocol` function of a proxy, and adds the names of the headers that it reads to `headers`. */
function callProtocol(
  state: RequestState,
  proxy: ProxyDef,
  protocol: NonNullable<ProxyDef["protocol"]>,
  isFirst: boolean,
  headers: string[],
): Found {
  const call = new Call({ state, def: proxy, address: undefined, isFirst }, "protocol");
  const context = {
    isFirst,
    connection: state.checkConnection,
    value(name: string): string | undefined {
      const header = call.header(name, true);
      headers.push(header);
      return state.headers.get(header) ?? undefined;
    },
  };
  const failed = { problem: "its protocol function failed" };
  try {
    const outcome = callUser(state, call.what, () => protocol(context));
    if (!outcome.ok || call.violation) return failed;
    const { value } = outcome;
    if (value === undefined || typeof value === "string") return { text: value };
    call.wrongValue("text or undefined");
    return failed;
  } catch {
    return { problem: `${headers.join(" and ")} can't be read` };
  }
}

function noProtocol(proxy: string, cause: string, advice = ""): ProtocolReading {
  return {
    protocol: undefined,
    missing: {
      proxy,
      cause,
      message: () =>
        `hopwalk: "${proxy}" should say whether a visitor used http or https, but ${cause}, so protocol is undefined${advice}`,
    },
  };
}

function reading(
  state: RequestState,
  proxy: string,
  headers: readonly string[],
  found: Found,
): ProtocolReading {
  const missing = (cause: string, advice?: string) => noProtocol(proxy, cause, advice);
  if ("problem" in found) return missing(found.problem);
  const names = headers.join(" and ");
  const protocol = PROTOCOLS.get(found.text?.trim().toLowerCase() ?? "");
  if (protocol !== undefined)
    return { protocol, source: headers.length === 0 ? proxy : `${proxy}, from ${names}` };
  if (headers.length === 0) return missing("its protocol function gave neither");
  return missing(
    state.headers.anyCame(headers) ? `${names} says neither` : `${names} didn't come`,
    `. Let "${proxy}" write it on every request`,
  );
}

/**
 * The reading when the outermost proxy's header is lost, because one nearer to the app wrote the same one
 * again. A proxy that repeats is in `nearer` once for each further time.
 */
function overwritten(
  { start }: RequestState,
  { name: proxy }: ProxyDef,
  nearer: readonly ProxyDef[],
  header: string,
): ProtocolReading | undefined {
  const other = nearer.find(({ reads }) => reads.protocol === header)?.name;
  const missing = (cause: string, message: () => string): ProtocolReading => ({
    protocol: undefined,
    missing: { proxy, cause, message },
  });
  const lost = "wrote about the visitor is lost then, so protocol is undefined";
  const byAnother = (name: string, advice: string) =>
    missing(
      `${name} writes ${header} too`,
      () =>
        `hopwalk: "${name}" is nearer to your app than "${proxy}" and writes ${header} too. What "${proxy}" ${lost}. ${advice}`,
    );
  if (other === proxy)
    return missing(
      `${header} was written more than once`,
      () =>
        `hopwalk: a request came through "${proxy}" more than once, and each time it writes ${header}. What the outermost one ${lost}`,
    );
  if (other !== undefined)
    return byAnother(
      other,
      `If your settings for "${other}" name this header as protocol, let it pass the header on, and take protocol out there`,
    );
  // A platform that says who connected to it took the request from the proxy, and writes how it was called itself.
  const platform = start.kind === ConnectionKind.PLATFORM && start.ip !== undefined;
  if (!platform || header !== "x-forwarded-proto") return undefined;
  return byAnother(
    start.name,
    `Let "${proxy}" write it in a header of its own, and name that one as protocol`,
  );
}
