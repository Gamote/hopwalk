import type { ProxyDef } from "./define-proxy.js";
import { formatHost, type HostNames, parseHost } from "./host-names.js";
import type { RequestState } from "./request-state.js";
import type { WalkSummary } from "./walk.js";

/** The name under which a request reached the app. */
export interface HostReading {
  readonly host: string | undefined;
  /** Whether `hosts` names it, and it didn't pass only because of `"*"`. */
  readonly isListed: boolean;
  /** For `explain()`: the proxy that reported the name, unless it is the one in `Host`. */
  readonly via?: string;
  /** For `explain()`: where the name stood, or why there is none. */
  readonly note?: string;
}

export const NO_HOST: HostReading = Object.freeze({ host: undefined, isListed: false });

/** A text that should be a name, and where it stood; or why there is none. */
type Found = { readonly via?: string } & (
  | { readonly text: string; readonly where: string }
  | { readonly problem: string }
);

/**
 * Reads the name that the client asked for: from the outermost proxy that reports one, or from `Host` when
 * none does. Only a name that `hosts` takes comes out, because anyone can write `Host`. It never changes
 * what the walk found, even when a header can't be read.
 */
export function readHost(
  state: RequestState,
  { used }: WalkSummary,
  hosts: HostNames | undefined,
): HostReading {
  if (hosts === undefined) return NO_HOST;
  const found = findHost(state, used);
  const via = found.via === undefined ? {} : { via: found.via };
  const none = (note: string): HostReading => ({ ...NO_HOST, ...via, note });
  if ("problem" in found) return none(found.problem);
  const { text, where } = found;
  const parsed = parseHost(text);
  if (parsed === undefined) return none(`${where} has ${text.length} characters that are no name`);
  const isListed = hosts.lists(parsed);
  if (isListed || hosts.takesAny)
    return { host: formatHost(parsed), isListed, ...via, note: where };
  const { name, port } = parsed;
  return none(
    port !== undefined && hosts.lists({ name, port: undefined })
      ? `hosts has ${name} without the port ${port} that ${where} has. If your visitors use this port, add it there`
      : `${formatHost(parsed)} in ${where} isn't in hosts`,
  );
}

function findHost(state: RequestState, used: readonly ProxyDef[]): Found {
  try {
    for (const [index, { name: via, reads }] of [...used.entries()].reverse()) {
      if (reads.host !== undefined)
        return { via, ...nameIn(state, reads.host, used.slice(0, index)) };
      if (reads.forwarded === 0) continue;
      const entries = used
        .slice(0, index + 1)
        .reduce((sum, proxy) => sum + proxy.reads.forwarded, 0);
      const text = state.forwarded().value(entries - 1, "host");
      if (text !== undefined) return { via, text, where: "host in forwarded" };
    }
    const text = state.headers.get("host");
    return text === null ? { problem: "Host didn't come" } : { text, where: "Host" };
  } catch {
    return { problem: "the headers can't be read" };
  }
}

/**
 * The name that a proxy wrote into a header. Those of the proxies nearer to the app stand after it. With more
 * names than these proxies write there is none: a proxy that copies `Host` also copies a comma in it, so the
 * last name can be the visitor's own as well as the proxy's.
 */
function nameIn(
  state: RequestState,
  header: string,
  nearer: readonly ProxyDef[],
): Exclude<Found, { via: string }> {
  const text = state.headers.get(header);
  if (text === null) return { problem: `${header} didn't come` };
  const names = text.split(",").map((name) => name.trim());
  const writers = nearer.filter(({ reads }) => reads.host === header).map(({ name }) => name);
  const expected = writers.length + 1;
  const [own] = names;
  if (own !== undefined && names.length === expected) return { text: own, where: header };
  if (names.length > expected)
    return {
      problem: `${header} has ${names.length} names, and your settings expect ${expected}. Either the visitor wrote one too, or a proxy adds one whose reads have no host`,
    };
  return {
    problem: `${header} has ${names.length} of ${expected} names. Take host out of the reads of ${[...new Set(writers)].map((name) => `"${name}"`).join(" and ")} if it passes this header on`,
  };
}
