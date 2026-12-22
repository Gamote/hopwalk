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
  const byVia = new Map<string, Set<Assurance>>();
  for (const { via, path } of reached([{ via: CONNECTION, path: Assurance.STRONG }], positions))
    byVia.set(via, (byVia.get(via) ?? new Set()).add(path));
  return byVia;
}

/** Where a walk can be: the proxy that was used last, and the assurance up to there. */
interface Reached {
  readonly via: string;
  readonly path: Assurance;
}

function reached(from: readonly Reached[], positions: readonly Position[]): readonly Reached[] {
  let states = from;
  for (const position of positions) {
    const used =
      position.kind === "one-of"
        ? position.members.flatMap((member) => reached(states, member))
        : states.flatMap(({ path }) =>
            possibleAssurances(position).map((assurance) => ({
              via: position.name,
              path: weakest(path, assurance),
            })),
          );
    // Past a proxy that isn't required, the next one is checked with the same address.
    const next =
      position.required === false || typeof position.required === "function"
        ? [...states, ...used]
        : used;
    states = [...new Map(next.map((state) => [`${state.via}|${state.path}`, state])).values()];
  }
  return states;
}
