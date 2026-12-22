import type { CoreAnomalies } from "./anomalies.js";
import type { ClientAddress } from "./client-address.js";
import type { AnyProxy, ExtraOfProxy, ViewsOf } from "./define-proxy.js";
import { Engine, registerEngine } from "./engine.js";
import type { HopwalkInput } from "./input.js";
import type { Simplify, UnionToIntersection } from "./literal-checks.js";
import { checkSettings, type HopwalkSettings } from "./settings.js";
import { Warnings } from "./warnings.js";

export interface ExtraOf<Proxies extends readonly AnyProxy[]> {
  readonly codes: Simplify<
    CoreAnomalies & UnionToIntersection<ExtraOfProxy<Proxies[number]>["codes"]>
  >;
  readonly reasons: ExtraOfProxy<Proxies[number]>["reasons"];
}

export type ResultOfTypes<Proxies extends readonly AnyProxy[]> = ClientAddress<
  ViewsOf<Proxies>,
  ExtraOf<Proxies>
>;

/** What `resolve` returns for an instance type. */
export type ResultOf<A> =
  A extends Hopwalk<infer Proxies, infer _Req> ? ResultOfTypes<Proxies> : never;
/** The request type an instance's settings declare; unknown when none. */
export type RequestOf<A> = A extends Hopwalk<infer _Proxies, infer Req> ? Req : never;

/**
 * Works out who connected, from the proxies in front of the app, nearest the app first.
 * `new Hopwalk()` with nothing configured gives the connection's own address, never one from a header.
 * The settings are checked when it is constructed, and a mistake throws `HopwalkConfigError`.
 * `resolve` never throws: a failure inside the library gives a result with `INTERNAL_ERROR` and no
 * client.
 */
export class Hopwalk<const Proxies extends readonly AnyProxy[] = readonly [], Req = unknown> {
  /** Resolves one request. A property, so it works when taken off the instance (`const { resolve } = hopwalk`). */
  readonly resolve: (input: HopwalkInput<Req>) => ResultOfTypes<Proxies>;
  readonly #engine: Engine;

  constructor(settings?: HopwalkSettings<Proxies, Req>) {
    const { settings: checked, onWarning } = checkSettings(settings);
    const engine = new Engine(checked, new Warnings(onWarning));
    this.#engine = engine;
    this.resolve = (input) => engine.resolve(input) as ResultOfTypes<Proxies>;
    registerEngine(this, engine);
  }

  /**
   * The configuration as text: every proxy with its check and what its assurance rests on, its reads,
   * which `via` names can give a fully trusted client at which assurance, and the
   * declarations that silently change results when wrong. Names only, never a function body.
   */
  describeSettings(): string {
    return this.#engine.describe();
  }
}
