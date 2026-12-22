import type { ProxyDef } from "./define-proxy.js";
import { CONNECTION } from "./input.js";
import { formatAddress, type IpBytes, sameAddress } from "./ip-parse.js";
import {
  AddressSource,
  allowedFrom,
  IpCategory,
  ipCategory,
  PRIVATE_CATEGORIES,
} from "./ip-special.js";
import type { RequestState } from "./request-state.js";

// What a request can show about a mistake in the settings, and what the warning then says. A visitor
// from the internet must not be able to cause any of it.

/** Where a walk ended: at an address, reported by a proxy or the connection's own. */
interface WalkEnd {
  readonly ip: IpBytes;
  readonly via: string;
  /** The proxies that aren't required and whose `trust` doesn't have the address. */
  readonly skipped: readonly string[];
}

/**
 * Whether the address a walk ended at looks like that of a proxy the settings don't name: it is private,
 * and the next other address in X-Forwarded-For is from further out.
 */
export function proxyIsMissing(ip: IpBytes, state: RequestState): boolean {
  const category = ipCategory(ip);
  if (!PRIVATE_CATEGORIES.includes(category)) return false;
  for (let index = state.cursor; ; index += 1) {
    const next = state.forwardedFor().read(index, { allowPort: true });
    if (next.kind !== "address") return false;
    // A proxy that is read by a header can add the same address here as well.
    if (sameAddress(next.ip, ip)) continue;
    if (allowedFrom(next.ip, AddressSource.EDGE)) return true;
    // Only this machine connects from loopback, so any other address there came through a proxy on it.
    return category === IpCategory.LOOPBACK && ipCategory(next.ip) !== IpCategory.LOOPBACK;
  }
}

/** The text of `PROXY_NOT_IN_SETTINGS`. It names only a private address, never a visitor's. */
export function missingProxyMessage({ ip, via, skipped }: WalkEnd): string {
  const address = formatAddress(ip);
  const names = skipped.map((name) => `"${name}"`).join(" or ");
  if (via !== CONNECTION) {
    const place = names === "" ? "" : `the trust of ${names}, or to `;
    return `hopwalk: "${via}" reports the private address ${address}, and X-Forwarded-For has another address before it. If ${address} is a proxy of yours, or a server that calls your API for a visitor, every visitor now gets its address, so add it to ${place}your settings after "${via}". Until then the address is only WEAK`;
  }
  const [why, fix] =
    names === ""
      ? ["your settings name no proxy", "add the proxy to your settings"]
      : [
          `that address isn't in the trust of ${names}`,
          `add it to ${skipped.length === 1 ? "that trust" : "the right one"}, or add the proxy to your settings`,
        ];
  return `hopwalk: a request came from ${address} with an X-Forwarded-For header, but ${why}. If a proxy stands in front of your app, every visitor now gets that address, so ${fix}. A server of yours that calls your API for a visitor is such a proxy too. Until then the address is only WEAK. If nothing of yours stands there, don't add it, because the sender wrote the header`;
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
