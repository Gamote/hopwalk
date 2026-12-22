import type { ProxyDef } from "./define-proxy.js";
import { formatAddress, type IpBytes, sameAddress } from "./ip-parse.js";
import { setContains } from "./ip-ranges.js";
import {
  AddressSource,
  allowedFrom,
  IpCategory,
  ipCategory,
  PRIVATE_CATEGORIES,
} from "./ip-special.js";
import { repeatRanges } from "./proxy-spec.js";
import type { RequestState } from "./request-state.js";

// What a request can show about a mistake in the settings, and what the warning then says. With right
// settings, a visitor from the internet can cause it only where something replaces their address with a
// private one on the way in.

/**
 * How many entries are searched for a visitor. Nobody has as many proxies in a row, and the sender can
 * write more entries, but only to the left of what the proxies add.
 */
const MOST_ENTRIES = 32;

/**
 * Whether the address a walk ended at looks like that of a proxy the settings don't name: it is private,
 * and further left in X-Forwarded-For comes a public one. The private ones in between can be other
 * proxies that are missing too. An entry that is no address ends the search, since nobody can say who
 * wrote what is left of it.
 *
 * `known` are the addresses of the walk, `ip` included. A proxy that is read by a header can leave them
 * in X-Forwarded-For, where they show nothing new.
 */
export function proxyIsMissing(
  ip: IpBytes,
  known: readonly IpBytes[],
  state: RequestState,
): boolean {
  const category = ipCategory(ip);
  if (!PRIVATE_CATEGORIES.includes(category)) return false;
  for (let index = state.cursor; index < state.cursor + MOST_ENTRIES; index += 1) {
    const next = state.forwardedFor().read(index, { allowPort: true });
    if (next.kind !== "address") return false;
    if (known.some((address) => sameAddress(address, next.ip))) continue;
    if (allowedFrom(next.ip, AddressSource.EDGE)) return true;
    // Only this machine connects from loopback, so any other address there came through a proxy on it.
    if (category === IpCategory.LOOPBACK && ipCategory(next.ip) !== IpCategory.LOOPBACK)
      return true;
  }
  return false;
}

/**
 * Whether an address is in the ranges of the proxy that reported it, and `repeats` is safe to recommend
 * there. With `treatAsStrong` it isn't: that reason may be only about who connects to the app, and with
 * `repeats` every machine in the ranges could make up a `STRONG` address. Neither is it for a proxy with
 * `values`, whose code may find the address in one of those.
 */
function couldRepeat({ trust, reads, treatAsStrong }: ProxyDef, ip: IpBytes): boolean {
  if (treatAsStrong !== undefined || reads.values.length > 0) return false;
  const ranges = repeatRanges(trust, reads);
  return typeof ranges !== "string" && setContains(ranges, ip);
}

/**
 * The text of `PROXY_NOT_IN_SETTINGS`, for an address that `reporter` reported, or that connected when
 * there is none. It names only a private address, never a visitor's, and it says when to add nothing,
 * since a stranger can cause it where their address was replaced.
 */
export function missingProxyMessage(ip: IpBytes, reporter: ProxyDef | undefined): string {
  const address = formatAddress(ip);
  if (reporter === undefined)
    return `hopwalk: a request came from ${address} with an X-Forwarded-For header, but not through a proxy that your settings name. If a proxy stands in front of your app, every visitor now gets that address, so add the proxy to your settings, or correct its trust if it is there already. A server of yours that calls your API for a visitor is such a proxy too. Until then the address is only WEAK. If nothing of yours stands there, don't add it, because the sender wrote the header`;
  const via = reporter.name;
  if (couldRepeat(reporter, ip))
    return `hopwalk: "${via}" reports the private address ${address}, which is in the ranges of its own trust, and X-Forwarded-For has another address before it. If ${address} is one more proxy of yours, or a server that calls your API for a visitor, every visitor now gets its address, so set repeats: true on "${via}", or correct the trust of its own entry if it has one already. Until then the address is only WEAK. If it is neither, as with Docker's gateway or a Kubernetes node, don't set it, because the sender wrote the header`;
  return `hopwalk: "${via}" reports the private address ${address}, and X-Forwarded-For has another address before it. If ${address} is a proxy of yours, or a server that calls your API for a visitor, every visitor now gets its address, so add it to your settings after "${via}", or correct its trust if it is there already. Until then the address is only WEAK. If it is neither, as with Docker's gateway or a Kubernetes node, don't add it, because the sender wrote the header`;
}

/**
 * How many addresses the proxy at the cursor sent, when `forwardedFor` says that it adds more; undefined
 * when it sent enough, or none at all, as in a health check.
 */
export function addressesSentShort(proxy: ProxyDef, state: RequestState): number | undefined {
  const declared = proxy.reads.forwardedFor;
  if (declared < 2) return undefined;
  const header = state.forwardedFor();
  if (header.read(state.cursor, { allowPort: true }).kind !== "address") return undefined;
  const furthest = header.read(state.cursor + declared - 1);
  if (furthest.kind !== "missing" || furthest.entries === undefined) return undefined;
  return furthest.entries.found - state.cursor;
}

/** The text of `FORWARDED_FOR_TOO_HIGH`. */
export function forwardedForTooHighMessage(proxy: ProxyDef, sent: number): string {
  const declared = proxy.reads.forwardedFor;
  return `hopwalk: "${proxy.name}" sent ${sent} ${sent === 1 ? "address" : "addresses"} in X-Forwarded-For, but forwardedFor: ${declared} says that it adds ${declared}. Write the number of addresses that your proxy adds. Until then, a visitor who sends a made-up X-Forwarded-For can choose their address`;
}
