import { Assurance, weakest } from "./assurance.js";
import type { Position, ProxyDef } from "./define-proxy.js";
import { CONNECTION } from "./input.js";
import { proxyDefs } from "./settings.js";
import { trustAssurances } from "./trust.js";

/**
 * Per `via`, the assurances a fully trusted client can have when the request reached a server; a
 * platform's connection can only lower them.
 */
export type Reachability = ReadonlyMap<string, ReadonlySet<Assurance>>;

function possibleAssurances(proxy: ProxyDef): readonly Assurance[] {
  return proxy.trust === undefined
    ? [Assurance.STRONG, Assurance.WEAK]
    : trustAssurances(proxy.trust, proxy.treatAsStrong);
}

/** Whether a fully trusted client can be `STRONG`. */
export function strongIsReachable(reachability: Reachability): boolean {
  return [...reachability.values()].some((assurances) => assurances.has(Assurance.STRONG));
}

/** The proxies that make every client `WEAK` whose request came through them. */
export function weakProxies(positions: readonly Position[]): ReadonlySet<string> {
  const weak = proxyDefs(positions).filter(
    (proxy) => !possibleAssurances(proxy).includes(Assurance.STRONG),
  );
  return new Set(weak.map(({ name }) => name));
}

/**
 * Which assurances a chain can reach, for `ASSURANCE_UNREACHABLE` and `describeSettings()`. An
 * over-approximation: a proxy whose check is a function may be trusted at either assurance, and a proxy
 * that can tag infrastructure or make a result not fully trusted is assumed not to.
 */
export function computeReachability(positions: readonly Position[]): Reachability {
  let states: { via: string; path: Assurance }[] = [{ via: CONNECTION, path: Assurance.STRONG }];
  for (const position of positions) {
    const next = new Map<string, { via: string; path: Assurance }>();
    // Past a proxy that isn't required, the next one is checked with the same address.
    if (position.required === false || typeof position.required === "function")
      for (const state of states) next.set(`${state.via}|${state.path}`, state);
    for (const state of states)
      for (const proxy of proxyDefs([position]))
        for (const assurance of possibleAssurances(proxy)) {
          const path = weakest(state.path, assurance);
          next.set(`${proxy.name}|${path}`, { via: proxy.name, path });
        }
    states = [...next.values()];
  }
  const byVia = new Map<string, Set<Assurance>>();
  for (const { via, path } of states) byVia.set(via, (byVia.get(via) ?? new Set()).add(path));
  return byVia;
}
