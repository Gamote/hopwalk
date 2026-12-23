import { type AnomalyClass, CoreAnomalyClasses } from "./anomalies.js";
import { ConfigErrorCode, HopwalkConfigError } from "./config-error.js";
import {
  ENTRY_HEADER_KEYS,
  ENTRY_HEADERS,
  type EntryHeader,
  FORWARDED_FOR,
  isToken,
} from "./headers.js";
import type { CONNECTION } from "./input.js";
import { type IpRanges, optionalReason } from "./ip-ranges.js";
import type { Problem, Simplify, UnionToIntersection } from "./literal-checks.js";
import type { OneOfDef } from "./one-of.js";
import {
  ANOMALY_CLASSES,
  type CheckedProxySpec,
  CORE_REASONS,
  checkEdge,
  checkHealthCheck,
  checkName,
  checkRepeats,
  checkRequired,
  type RequiredOption,
  type TrustedProxySpec,
  tokenList,
  trustCheck,
  uniqueNames,
  type WhenNotFirst,
} from "./proxy-spec.js";
import type { ReadContext } from "./read-context.js";
import {
  type CredentialsOfTrust,
  credentialNames,
  planTrust,
  type RequestOfTrust,
  type ScopedCredentials,
  type Trust,
  type TrustGrammar,
  type TrustPlan,
} from "./trust.js";
import type { TrustContext } from "./trust-context.js";
import type { ViewContext } from "./view-context.js";

/**
 * The key of the member only the compiler sees, through which a proxy's type carries: a record from each
 * name it holds to that name's view (a oneOf holds several); the request type its checks need; the codes
 * it registers with their classes, its stop reasons and its scoped credential names.
 */
declare const PROXY_TYPES: unique symbol;

export interface AnyProxyExtra {
  readonly codes: object;
  readonly reasons: string;
  readonly credentials: string;
}
interface NoExtra {
  readonly codes: Record<never, never>;
  readonly reasons: never;
  readonly credentials: never;
}

/** A proxy, by the views it holds per name, the request type its checks need and what it registers. */
export interface ProxyOf<
  out Views extends object,
  in Req = unknown,
  out X extends AnyProxyExtra = NoExtra,
> {
  readonly [PROXY_TYPES]: {
    readonly views: Views;
    readonly request: (request: Req) => void;
    readonly extra: X;
  };
}
/** A proxy named `N` with a view of type `View`. */
export type HopwalkProxy<
  N extends string,
  View = undefined,
  X extends AnyProxyExtra = NoExtra,
  Req = unknown,
> = ProxyOf<{ readonly [K in N]: View }, Req, X>;
/** The shape every proxy has, with no request type, so it does not steer inference. */
export interface AnyProxy {
  readonly [PROXY_TYPES]: { readonly views: object; readonly extra: AnyProxyExtra };
}

type ViewsOfProxy<H> = H extends ProxyOf<infer V, never, AnyProxyExtra> ? V : never;
export type NamesOfProxy<H> =
  H extends ProxyOf<infer V, never, AnyProxyExtra> ? keyof V & string : never;
export type RequestOfProxy<H> = H extends ProxyOf<object, infer R, AnyProxyExtra> ? R : never;
export type ExtraOfProxy<H> = H extends ProxyOf<object, never, infer X> ? X : never;

export type ViewsOf<Proxies extends readonly AnyProxy[]> = Simplify<
  UnionToIntersection<ViewsOfProxy<Proxies[number]>>
>;
export type ProxyNames<Proxies extends readonly AnyProxy[]> = NamesOfProxy<Proxies[number]>;

type FirstRepeat<
  Proxies extends readonly unknown[],
  Seen extends string = never,
> = Proxies extends readonly [infer First, ...infer Rest]
  ? [Extract<NamesOfProxy<First>, Seen>] extends [never]
    ? FirstRepeat<Rest, Seen | NamesOfProxy<First>>
    : Extract<NamesOfProxy<First>, Seen>
  : never;

export type UniqueProxies<Proxies extends readonly unknown[]> =
  string extends NamesOfProxy<Proxies[number]>
    ? unknown
    : [FirstRepeat<Proxies>] extends [never]
      ? typeof CONNECTION extends NamesOfProxy<Proxies[number]>
        ? Problem<'hopwalk: "connection" is the name via gives the connection itself; choose another name'>
        : unknown
      : Problem<`hopwalk: the name ${FirstRepeat<Proxies> & string} is used twice; proxies and credential checks share one name space`>;

const POSITION_DATA = Symbol("hopwalk.proxy");

/** The declaration that a proxy adds nothing to a header of entries. */
export const APPENDS = {
  forwardedFor: "appendsForwardedFor",
  forwarded: "appendsForwarded",
} as const satisfies Record<EntryHeader, string>;

/** A proxy as the library holds it. */
export interface ProxyDef {
  readonly kind: "proxy";
  readonly name: string;
  readonly reads: {
    readonly headers: readonly string[];
    readonly values: readonly string[];
    readonly forwardedFor: number;
    readonly forwarded: number;
    readonly proxyProtocol: boolean;
    readonly appendsNothing: Readonly<Record<EntryHeader, boolean>>;
    readonly protocol: string | undefined;
    readonly host: string | undefined;
  };
  readonly anomalies: ReadonlyMap<string, AnomalyClass>;
  readonly reasons: ReadonlySet<string>;
  /** Declared credential names, unscoped, those of `trust` included. */
  readonly credentials: readonly string[];
  readonly healthCheck:
    | { readonly userAgent: string; readonly whenNotFirst: WhenNotFirst }
    | undefined;
  readonly edge: { readonly allowPrivate: boolean } | undefined;
  readonly required: RequiredOption | undefined;
  /** For a proxy that repeats, its ranges: an address there that it reports is one more of them. */
  readonly repeats: IpRanges | undefined;
  readonly trust: TrustPlan | undefined;
  readonly treatAsStrong: string | undefined;
  readonly check: (at: TrustContext<string, string, string>) => unknown;
  readonly read: (
    at: ReadContext<string, string, string, string, number, boolean, string, number>,
  ) => unknown;
  readonly view: ((at: ViewContext<string, string>) => unknown) | undefined;
  readonly protocol:
    | ((
        at: Pick<ViewContext<string, string>, "value"> &
          Pick<TrustContext<string, string, string>, "isFirst" | "connection">,
      ) => unknown)
    | undefined;
}

export type Position = ProxyDef | OneOfDef;

export function findPosition(value: unknown): Position | undefined {
  if (typeof value !== "object" || value === null || !(POSITION_DATA in value)) return undefined;
  return (value as { [POSITION_DATA]: Position })[POSITION_DATA];
}

export function makeProxy<T>(position: Position): T {
  return Object.freeze({ [POSITION_DATA]: position }) as unknown as T;
}

/**
 * Writes a proxy: a component in front of the app, with a check (is this really that component?) and a
 * read (who handed it the request?). Everything it does is declared: the headers it reads as addresses
 * and as text, its positional and PROXY reads, its codes with their classes, its reasons, its
 * credential names, its health check, whether it is an edge. `trust` is a list, as the presets take it, or a function.
 * A context call outside the declarations throws, and the call then fails: in a check, not trusted;
 * in a read, the walk stops; both with `TRUST_CHECK_ERROR`.
 */
export function defineProxy<
  const N extends string,
  const H extends string = never,
  const V extends string = never,
  const F extends number = never,
  const P extends boolean = false,
  const C extends Readonly<Record<string, AnomalyClass>> = Record<never, never>,
  const R extends string = never,
  const CL extends readonly string[] = readonly [],
  Req = unknown,
  View = undefined,
  const E extends number = never,
>(
  spec: CheckedProxySpec<N, H, V, F, P, C, R, CL, Req, View, E>,
): ProxyOf<
  { readonly [Name in N]: View },
  Req,
  {
    readonly codes: C;
    readonly reasons: R;
    readonly credentials: ScopedCredentials<N, CL[number]>;
  }
>;
export function defineProxy<
  const N extends string,
  const H extends string = never,
  const V extends string = never,
  const F extends number = never,
  const P extends boolean = false,
  const C extends Readonly<Record<string, AnomalyClass>> = Record<never, never>,
  const R extends string = never,
  const CL extends readonly string[] = readonly [],
  View = undefined,
  const K extends Trust = never,
  const W extends string = never,
  const E extends number = never,
>(
  spec: TrustedProxySpec<N, H, V, F, P, C, R, CL, View, K, W, E> & TrustGrammar<K>,
): ProxyOf<
  { readonly [Name in N]: View },
  RequestOfTrust<K>,
  {
    readonly codes: C;
    readonly reasons: R;
    readonly credentials: ScopedCredentials<N, CL[number] | CredentialsOfTrust<K>>;
  }
>;
export function defineProxy(spec: CheckedProxySpec | TrustedProxySpec): unknown {
  if (typeof spec !== "object" || spec === null)
    throw new HopwalkConfigError(ConfigErrorCode.INVALID_OPTION, "defineProxy takes an object");
  const name = checkName(spec.name, "proxy");
  const { reads } = spec;
  if (typeof reads !== "object" || reads === null)
    throw new HopwalkConfigError(ConfigErrorCode.INVALID_OPTION, `${name} must declare its reads`);
  const lowerTokens = (key: "headers" | "values") => [
    ...new Set(tokenList(reads[key], `reads.${key}`, name).map((item) => item.toLowerCase())),
  ];
  const headers = lowerTokens("headers");
  const values = lowerTokens("values");
  const headerNamed = (key: "protocol" | "host") => {
    const list = reads[key] === undefined ? undefined : [reads[key]];
    return tokenList(list, `reads.${key}`, name)[0]?.toLowerCase();
  };
  const { forwardedFor = 0, forwarded = 0, proxyProtocol = false } = reads;
  if (typeof proxyProtocol !== "boolean")
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `reads.proxyProtocol of ${name} is a boolean`,
    );
  for (const key of ENTRY_HEADER_KEYS) {
    const entries: unknown = reads[key];
    const flag = APPENDS[key];
    if (entries !== undefined && !(Number.isInteger(entries) && Number(entries) >= 1)) {
      throw new HopwalkConfigError(
        ConfigErrorCode.INVALID_OPTION,
        `reads.${key} of ${name} is the number of entries it adds to ${ENTRY_HEADERS[key]}, 1 or more`,
      );
    }
    if (reads[flag] !== undefined && reads[flag] !== false) {
      throw new HopwalkConfigError(
        ConfigErrorCode.INVALID_OPTION,
        `reads.${flag} of ${name} can only be declared false`,
      );
    }
    if (reads[flag] === false && entries !== undefined) {
      throw new HopwalkConfigError(
        ConfigErrorCode.CONTRADICTORY_READS,
        `${name} declares ${key} and ${flag}: false`,
      );
    }
  }
  if (headers.includes(FORWARDED_FOR)) {
    throw new HopwalkConfigError(
      ConfigErrorCode.FORWARDED_FOR_AS_SINGLE_HEADER,
      `${name} reads x-forwarded-for as a single-address header; declare forwardedFor with the number of entries it appends`,
    );
  }
  if (values.includes(FORWARDED_FOR)) {
    throw new HopwalkConfigError(
      ConfigErrorCode.FORWARDED_FOR_AS_SINGLE_HEADER,
      `${name} reads x-forwarded-for as text, and a visitor can write its first entries; declare forwardedFor with the number of entries it appends, and compare them with at.parsedForwardedFor`,
    );
  }

  const anomalies = new Map<string, AnomalyClass>();
  if (spec.anomalies !== undefined) {
    if (typeof spec.anomalies !== "object" || spec.anomalies === null) {
      throw new HopwalkConfigError(
        ConfigErrorCode.INVALID_OPTION,
        `anomalies of ${name} must map codes to classes`,
      );
    }
    for (const [code, anomalyClass] of Object.entries(spec.anomalies)) {
      if (!isToken(code))
        throw new HopwalkConfigError(
          ConfigErrorCode.INVALID_NAME,
          `the code ${JSON.stringify(code)} of ${name} is not an HTTP token`,
        );
      if (code in CoreAnomalyClasses)
        throw new HopwalkConfigError(
          ConfigErrorCode.CODE_CONFLICT,
          `${code} is a core anomaly code; ${name} registers codes of its own`,
        );
      if (!ANOMALY_CLASSES.includes(anomalyClass)) {
        throw new HopwalkConfigError(
          ConfigErrorCode.INVALID_OPTION,
          `the class of ${code} on ${name} is one of ${ANOMALY_CLASSES.join(", ")}`,
        );
      }
      anomalies.set(code, anomalyClass);
    }
  }
  const reasons = tokenList(spec.reasons, "reasons", name);
  uniqueNames(reasons, "reason", name);
  for (const reason of reasons) {
    if (CORE_REASONS.includes(reason))
      throw new HopwalkConfigError(
        ConfigErrorCode.CODE_CONFLICT,
        `${reason} is a core stop reason; ${name} registers reasons of its own`,
      );
  }

  if (spec.trust === undefined) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_TRUST,
      `${name} needs trust: a list, or a function`,
    );
  }
  const trust = typeof spec.trust === "function" ? spec.trust : planTrust(spec.trust, name);
  const plan = typeof trust === "function" ? undefined : trust;
  if (spec.treatAsStrong !== undefined && plan === undefined) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `treatAsStrong on ${name} goes with a trust list; a trust function declares it with at.treatAsStrong`,
    );
  }
  const treatAsStrong = optionalReason(spec.treatAsStrong, `treatAsStrong on ${name}`);
  const credentials = [
    ...tokenList(spec.credentials, "credentials", name),
    ...(plan === undefined ? [] : credentialNames(plan)),
  ];
  uniqueNames(credentials, "credential", name);

  const healthCheck = checkHealthCheck(spec.healthCheck, name);
  if (healthCheck !== undefined && proxyProtocol) {
    throw new HopwalkConfigError(
      ConfigErrorCode.HEALTH_CHECK_WITH_PROXY_PROTOCOL,
      `${name} declares healthCheck and proxyProtocol: a request without a PROXY header already stops the walk`,
    );
  }
  if (healthCheck !== undefined && headers.length + forwardedFor + forwarded === 0) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_HEALTH_CHECK,
      `${name} declares healthCheck but reads no forwarding header, so any request with that User-Agent would match`,
    );
  }
  if (typeof spec.read !== "function")
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `read of ${name} must be a function`,
    );
  if (spec.view !== undefined && typeof spec.view !== "function") {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `view of ${name} must be a function`,
    );
  }
  if (spec.protocol !== undefined && typeof spec.protocol !== "function") {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `protocol of ${name} must be a function; the name of a header goes into reads.protocol`,
    );
  }
  const def: ProxyDef = Object.freeze({
    kind: "proxy",
    name,
    reads: Object.freeze({
      headers,
      values,
      forwardedFor,
      forwarded,
      proxyProtocol,
      appendsNothing: {
        forwardedFor: reads.appendsForwardedFor === false,
        forwarded: reads.appendsForwarded === false,
      },
      protocol: headerNamed("protocol"),
      host: headerNamed("host"),
    }),
    anomalies,
    reasons: new Set(reasons),
    credentials,
    healthCheck,
    edge: checkEdge(spec.edge, name),
    required: checkRequired(spec.required, name),
    repeats: checkRepeats(spec.repeats, name, plan, {
      headers,
      forwardedFor,
      forwarded,
      proxyProtocol,
    }),
    trust: plan,
    treatAsStrong,
    check: typeof trust === "function" ? trust : trustCheck(trust, treatAsStrong),
    read: spec.read,
    view: spec.view,
    protocol: spec.protocol,
  });
  return makeProxy(def);
}
