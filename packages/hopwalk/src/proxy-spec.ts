import { AnomalyClass, type CoreAnomalies } from "./anomalies.js";
import { ConfigErrorCode, HopwalkConfigError } from "./config-error.js";
import type { ProxyDef } from "./define-proxy.js";
import { type EntryHeader, isToken } from "./headers.js";
import { CONNECTION, type HopwalkInput } from "./input.js";
import { type IpRanges, readRangesData } from "./ip-ranges.js";
import type { NonEmptyReason, Problem, UniqueList } from "./literal-checks.js";
import type { IntegrityCodes, ReadContext, Report } from "./read-context.js";
import { StopReason } from "./stop-reason.js";
import { credentialCheck, type Trust, type TrustPlan } from "./trust.js";
import type { TrustContext, Trusted, TrustFunction } from "./trust-context.js";
import type { ViewContext } from "./view-context.js";

/** What a `healthCheck` declaration does on a proxy that is not the first in the list. */
export const WhenNotFirst = {
  /** Refused at start, `FIRST_PROXY_ONLY`: the default for a declaration the app writes. */
  REFUSE: "REFUSE",
  /**
   * Taken there, and recognised while no proxy before it was used: for a preset that cannot know its
   * position.
   */
  IGNORE: "IGNORE",
} as const;
export type WhenNotFirst = (typeof WhenNotFirst)[keyof typeof WhenNotFirst];

/**
 * `required` on a proxy: whether every request must come through it. It never makes a proxy trusted.
 *
 * - `true`, the default: a request that skips the proxy is not fully trusted, and raises
 *   `REQUIRED_PROXY_NOT_TRUSTED`.
 * - `false`, for a proxy only some visitors come through: for a request that skips it, the walk goes on
 *   as if the proxy weren't in the list. A mistake in the proxy's `trust`, such as a mistyped range,
 *   looks the same: when no other proxy follows, the proxy's own address is then returned as the
 *   visitor's. When a check throws or returns a promise, or the secret of a `secretHeader` is missing, the
 *   proxy counts as required for that request.
 * - A function decides per request, from the input without `request`. Only exactly `false` means not
 *   required.
 */
export type RequiredOption = boolean | ((input: HopwalkInput) => boolean);

/**
 * `edge` on a proxy: the outermost proxy the app vouches for. No proxy further out may read `X-Forwarded-For`
 * by position, and its report may not be private; `{ allowPrivate: true }` lifts only the second rule.
 * Left out, neither rule applies.
 */
export type Edge = true | { readonly allowPrivate: true };

type NoCoreCodes<C> = [Extract<keyof C, keyof CoreAnomalies>] extends [never]
  ? unknown
  : Problem<`hopwalk: ${Extract<keyof C, keyof CoreAnomalies> & string} is a core anomaly code; a proxy registers codes of its own`>;
type NoCoreReasons<R> = [Extract<R, StopReason>] extends [never]
  ? unknown
  : Problem<`hopwalk: ${Extract<R, StopReason> & string} is a core stop reason; a proxy registers reasons of its own`>;

/** The first proxy's own health check, a request it starts itself, recognised by its exact `User-Agent`. */
export interface HealthCheck {
  readonly userAgent: string;
  /** What the declaration does on a proxy that is not first. Default `REFUSE`. */
  readonly whenNotFirst?: WhenNotFirst | undefined;
}

/** What every `defineProxy` spec holds, whichever way the proxy is trusted. */
interface ProxySpecBase<
  N extends string,
  H extends string,
  V extends string,
  F extends number,
  P extends boolean,
  C extends Readonly<Record<string, AnomalyClass>>,
  R extends string,
  CL extends readonly string[],
  View,
  E extends number,
> {
  readonly name: N;
  readonly reads: {
    /** Headers read as addresses (`header`, `parsed`). */
    readonly headers?: readonly H[] | undefined;
    /** X-Forwarded-For entries this proxy appends, read by position. */
    readonly forwardedFor?: F | undefined;
    /** Entries that this proxy adds to the standard `Forwarded` header, read by position. */
    readonly forwarded?: E | undefined;
    /** Headers read as text (`value`). */
    readonly values?: readonly V[] | undefined;
    /** The PROXY protocol source; first proxy only. */
    readonly proxyProtocol?: P | undefined;
    /** Declared by a proxy that reads a single header and appends nothing to X-Forwarded-For. */
    readonly appendsForwardedFor?: false | undefined;
    /** Declared by a proxy that isn't read from `Forwarded` and adds nothing to it. */
    readonly appendsForwarded?: false | undefined;
    /** The header in which this proxy writes `http` or `https` on every request, whatever the visitor sent. */
    readonly protocol?: string | undefined;
    /** The header in which this proxy writes the name that it was asked for, for a proxy that changes `Host`. */
    readonly host?: string | undefined;
  };
  readonly anomalies?: (C & NoCoreCodes<C>) | undefined;
  readonly reasons?: (readonly R[] & NoCoreReasons<R>) | undefined;
  /** The names of its `at.credential` checks. */
  readonly credentials?: (CL & UniqueList<CL>) | undefined;
  /** The proxy's own health check: its client is infrastructure, never a visitor. First proxy only. */
  readonly healthCheck?: HealthCheck | undefined;
  readonly edge?: Edge | undefined;
  /**
   * Whether every request must come through this proxy, default true: a request that skips
   * it is then not fully trusted. With `false`, a mistyped range in `trust` can return the proxy's
   * own address as the visitor's, fully trusted: see {@link RequiredOption}.
   */
  readonly required?: RequiredOption | undefined;
  /**
   * One or more of these proxies, one behind the other: while the address it reports is in the ranges of
   * `trust`, `read` runs again for the next one. Only with a `trust` of ranges alone and
   * `forwardedFor: 1`. The client is `WEAK` unless `treatAsStrong` says otherwise.
   */
  readonly repeats?: boolean | undefined;
  /** Who handed it the request? */
  read(at: ReadContext<H, V, keyof C & string, R, F, P, IntegrityCodes<C>, E>): Report;
  /**
   * The protocol, `http` or `https`, for a proxy that writes it in a form of its own, such as JSON. It
   * reads headers declared in `values`, and it wins over `reads.protocol`, which then only says which
   * header this proxy overwrites. `isFirst` is true when no other proxy stood between it and the app.
   */
  protocol?(
    at: Pick<ViewContext<H, V>, "value"> &
      Pick<TrustContext<string, string, string>, "isFirst" | "connection">,
  ): string | undefined;
  /** Plain data for `who.at(name).view`, computed only when the read gave a report. */
  view?(at: ViewContext<H, V>): View;
}

/** A `defineProxy` spec trusted by a function. */
export interface CheckedProxySpec<
  N extends string = string,
  H extends string = string,
  V extends string = string,
  F extends number = number,
  P extends boolean = boolean,
  C extends Readonly<Record<string, AnomalyClass>> = Readonly<Record<string, AnomalyClass>>,
  R extends string = string,
  CL extends readonly string[] = readonly string[],
  Req = unknown,
  View = unknown,
  E extends number = number,
> extends ProxySpecBase<N, H, V, F, P, C, R, CL, View, E> {
  readonly trust: TrustFunction<keyof C & string, R, CL[number], Req>;
  readonly treatAsStrong?: undefined;
  readonly repeats?: false | undefined;
}

/** A `defineProxy` spec trusted by a list, the way the presets are. */
export interface TrustedProxySpec<
  N extends string = string,
  H extends string = string,
  V extends string = string,
  F extends number = number,
  P extends boolean = boolean,
  C extends Readonly<Record<string, AnomalyClass>> = Readonly<Record<string, AnomalyClass>>,
  R extends string = string,
  CL extends readonly string[] = readonly string[],
  View = unknown,
  K extends Trust = Trust,
  W extends string = string,
  E extends number = number,
> extends ProxySpecBase<N, H, V, F, P, C, R, CL, View, E> {
  /** How the proxy is trusted: ranges, a credential, a list, or `exclusiveConnection(reason)`. */
  readonly trust: K;
  /** The app's declaration that the proxy is `STRONG`, with the reason `describeSettings()` prints. */
  readonly treatAsStrong?: NonEmptyReason<W> | undefined;
}

export const ANOMALY_CLASSES: readonly string[] = Object.values(AnomalyClass);
export const CORE_REASONS: readonly string[] = Object.values(StopReason);

/** The name of a proxy or a oneOf: an HTTP token, and never the connection's own name. */
export function checkName(value: unknown, what: string): string {
  if (!isToken(value))
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_NAME,
      `the ${what} name ${JSON.stringify(value)} is not an HTTP token`,
    );
  if (value === CONNECTION)
    throw new HopwalkConfigError(
      ConfigErrorCode.DUPLICATE_NAME,
      `"connection" is the name via gives the connection itself; choose another ${what} name`,
    );
  return value;
}

export function tokenList(value: unknown, what: string, proxy: string): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value))
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `${what} of ${proxy} must be a list`,
    );
  for (const item of value) {
    if (!isToken(item))
      throw new HopwalkConfigError(
        ConfigErrorCode.INVALID_NAME,
        `${what} of ${proxy}: ${JSON.stringify(item)} is not an HTTP token`,
      );
  }
  return value as readonly string[];
}

export function uniqueNames(names: readonly string[], what: string, proxy: string): void {
  const repeated = names.find((name, index) => names.indexOf(name) !== index);
  if (repeated !== undefined)
    throw new HopwalkConfigError(
      ConfigErrorCode.DUPLICATE_NAME,
      `${proxy} declares the ${what} ${repeated} twice`,
    );
}

export function checkRequired(value: unknown, where: string): RequiredOption | undefined {
  if (value === undefined || typeof value === "boolean" || typeof value === "function")
    return value as RequiredOption | undefined;
  throw new HopwalkConfigError(
    ConfigErrorCode.INVALID_OPTION,
    `required on ${where} must be a boolean or a function of the input`,
  );
}

/**
 * A `User-Agent` a health check can match: non-empty, visible ASCII and inner spaces only, no
 * comma (two lines join with one), no space or tab at either end.
 */
export function checkHealthCheck(value: unknown, proxy: string): ProxyDef["healthCheck"] {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null)
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `healthCheck of ${proxy} must be an object`,
    );
  const { userAgent, whenNotFirst = WhenNotFirst.REFUSE } = value as {
    userAgent?: unknown;
    whenNotFirst?: unknown;
  };
  if (whenNotFirst !== WhenNotFirst.REFUSE && whenNotFirst !== WhenNotFirst.IGNORE) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `healthCheck.whenNotFirst of ${proxy} is one of ${Object.values(WhenNotFirst).join(", ")}`,
    );
  }
  const valid =
    typeof userAgent === "string" &&
    /^[\x20-\x7e]+$/.test(userAgent) &&
    !userAgent.includes(",") &&
    userAgent.trim() === userAgent;
  if (!valid) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_HEALTH_CHECK,
      `healthCheck.userAgent of ${proxy} can never match a request: it must be visible ASCII, without a comma or spaces at either end`,
    );
  }
  return { userAgent, whenNotFirst };
}

export function checkEdge(value: unknown, proxy: string): ProxyDef["edge"] {
  if (value === undefined) return undefined;
  if (value === true) return { allowPrivate: false };
  if (
    typeof value === "object" &&
    value !== null &&
    "allowPrivate" in value &&
    value.allowPrivate === true
  ) {
    return { allowPrivate: true };
  }
  throw new HopwalkConfigError(
    ConfigErrorCode.INVALID_OPTION,
    `edge on ${proxy} is true or { allowPrivate: true }`,
  );
}

/** The ranges in which a proxy can repeat, or why it can't, as the end of a sentence about it. */
export function repeatRanges(
  plan: TrustPlan | undefined,
  {
    headers,
    forwardedFor,
    forwarded,
    proxyProtocol,
  }: Pick<ProxyDef["reads"], "headers" | EntryHeader | "proxyProtocol">,
): IpRanges | string {
  if (plan?.kind !== "ranges")
    return "its trust has to be ranges and nothing else: any other check would take what the visitor wrote in X-Forwarded-For for one more proxy. Give a proxy that sends a secret an entry of its own";
  if (readRangesData(plan.ranges).exclusive !== undefined)
    return "exclusive isn't enough for it: that promises who connects to your app, and here every machine in the ranges can make up a visitor. If only your proxies have an address there, write treatAsStrong instead";
  if (forwardedFor !== 1 || forwarded > 0 || headers.length > 0 || proxyProtocol)
    return "it has to read one address for each proxy, with reads: { forwardedFor: 1 }";
  return plan.ranges;
}

/** The ranges in which a proxy repeats; undefined for one that doesn't. */
export function checkRepeats(
  value: unknown,
  proxy: string,
  plan: TrustPlan | undefined,
  reads: Parameters<typeof repeatRanges>[1],
): IpRanges | undefined {
  if (value === undefined || value === false) return undefined;
  if (value !== true)
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `repeats of ${proxy} must be a boolean`,
    );
  const ranges = repeatRanges(plan, reads);
  if (typeof ranges === "string")
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `${proxy} can't repeat, because ${ranges}`,
    );
  return ranges;
}

/** The check of a proxy trusted by its `trust` declaration. */
export function trustCheck(plan: TrustPlan, treatAsStrong: string | undefined): ProxyDef["check"] {
  return (at) => {
    const check = planned(plan, at);
    const declared = treatAsStrong === undefined ? check : at.treatAsStrong(treatAsStrong, check);
    return declared ?? at.reject(StopReason.NOT_TRUSTED);
  };
}

function planned(plan: TrustPlan, at: TrustContext<string, string, string>): Trusted | undefined {
  switch (plan.kind) {
    case "exclusive-connection":
      return at.exclusiveConnection();
    case "ranges":
      return at.inRanges(plan.ranges);
    case "parts": {
      // Outside the ranges the answer is no. A check that breaks would leave the request without one.
      if (plan.ranges !== undefined && at.inRanges(plan.ranges) === undefined) return undefined;
      const [first, ...others] = plan.credentials.map((credential) =>
        at.credential(credential.name, credentialCheck(credential)),
      );
      return at.all(first, ...others);
    }
  }
}
