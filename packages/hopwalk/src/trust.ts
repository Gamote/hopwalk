import { Assurance } from "./assurance.js";
import { ConfigErrorCode, HopwalkConfigError } from "./config-error.js";
import { isToken } from "./headers.js";
import type { HopwalkInput, NeedsRequest } from "./input.js";
import { trimSpacesAndTabs } from "./ip-parse.js";
import {
  assertTrustable,
  describeRanges,
  type IpRanges,
  ipRanges,
  isIpRanges,
  readRangesData,
  validReason,
} from "./ip-ranges.js";
import type {
  FirstDuplicate,
  NonEmptyReason,
  Problem,
  UnionToIntersection,
} from "./literal-checks.js";

declare const CREDENTIAL_BRAND: unique symbol;

declare const EXCLUSIVE_CONNECTION_BRAND: unique symbol;

/** What `exclusiveConnection` returns. */
export interface ExclusiveConnection {
  readonly [EXCLUSIVE_CONNECTION_BRAND]: true;
}

/**
 * A credential check: a value on the request that only one component can write on this path. Named,
 * for `describeSettings()` and tests; within a proxy the names are unique, and the proxy's name scopes them.
 */
export interface Credential<out N extends string = string, in Req = unknown> {
  readonly name: N;
  readonly [CREDENTIAL_BRAND]: { readonly request: (request: Req) => void };
}
/** The shape every credential has, with no request type, so it does not steer inference. */
export interface AnyCredential {
  readonly name: string;
  readonly [CREDENTIAL_BRAND]: object;
}

type TrustPart = IpRanges | AnyCredential;
/** How a proxy is trusted: an `IpRanges`, a string list of ranges, a credential, a trust list, or an exclusive connection. */
export type Trust =
  | ExclusiveConnection
  | IpRanges
  | AnyCredential
  | readonly string[]
  | readonly [TrustPart, ...TrustPart[]];

type RangesIn<C extends readonly unknown[]> = C extends readonly [infer F, ...infer R]
  ? F extends IpRanges
    ? [F, ...RangesIn<R>]
    : RangesIn<R>
  : [];
type CredentialNameList<C extends readonly unknown[]> = {
  [I in keyof C]: C[I] extends Credential<infer N, never> ? N : never;
};

/** unknown when the literal is acceptable, a Problem otherwise. */
export type CheckTrust<C> = C extends readonly []
  ? Problem<"hopwalk: a trust list needs something in it">
  : C extends readonly string[]
    ? unknown
    : C extends readonly TrustPart[]
      ? number extends C["length"]
        ? unknown
        : RangesIn<C>["length"] extends 0 | 1
          ? [Exclude<C[number], IpRanges>] extends [never]
            ? Problem<"hopwalk: a trust list holds one or more credential(...) values; pass an IpRanges alone, without a list">
            : [FirstDuplicate<CredentialNameList<C>>] extends [never]
              ? unknown
              : Problem<`hopwalk: two credential checks are named ${FirstDuplicate<CredentialNameList<C>> & string}`>
          : Problem<"hopwalk: two IpRanges in one list would admit only addresses in both; combine them with ipRanges([a, b])">
      : unknown;

/** The items of a trust list, or the trust value itself. */
type TrustParts<C> = C extends readonly (infer P)[] ? P : C;
export type CredentialsOfTrust<C> = Extract<TrustParts<C>, AnyCredential>["name"];
export type RequestOfTrust<C> = UnionToIntersection<
  TrustParts<C> extends infer P
    ? P extends Credential<string, infer R>
      ? NeedsRequest<R>
      : never
    : never
>;

/** A proxy's credential names as tests and `describeSettings()` see them: scoped by the proxy's name. */
export type ScopedCredentials<N extends string, C extends string> = [C] extends [never]
  ? never
  : `${N}.${C}`;

/** The `trust` grammar on a literal given to `defineProxy`, kept apart so that inference reads `trust` alone. */
export interface TrustGrammar<K> {
  readonly trust?: CheckTrust<NoInfer<K>>;
}

const CREDENTIAL_DATA = Symbol("hopwalk.credential");

interface CredentialData {
  readonly check: (input: HopwalkInput) => boolean;
}

/** A credential as the library holds it. */
export type CredentialImpl = Credential & { readonly [CREDENTIAL_DATA]: CredentialData };

/**
 * A credential check for `trust`: a value on the request that only that component can write on this
 * path, such as a certificate issued for this app alone. For a secret in a header there is
 * `secretHeader`. Never a header any client can send, and never one every customer of a vendor can set.
 * `check` receives the input and passes only by returning exactly `true`; a throw or a promise is
 * `TRUST_CHECK_ERROR`. In a list with an `IpRanges`, it is asked only when the address is in the ranges.
 * `name` is printed by `describeSettings()` and named by tests as `<proxy>.<name>`.
 */
export function credential<const N extends string, Req = unknown>(
  name: N,
  check: (input: HopwalkInput<Req>) => boolean,
): Credential<N, Req> {
  if (!isToken(name)) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_NAME,
      `the credential name ${JSON.stringify(name)} is not an HTTP token`,
    );
  }
  if (typeof check !== "function") {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_TRUST,
      `the credential ${name} needs a check function`,
    );
  }
  return Object.freeze({
    name,
    [CREDENTIAL_DATA]: { check: check as (input: HopwalkInput) => boolean },
  }) as unknown as Credential<N, Req>;
}

export function isCredential(value: unknown): value is CredentialImpl {
  return typeof value === "object" && value !== null && CREDENTIAL_DATA in value;
}

export function credentialCheck(credential: CredentialImpl): CredentialData["check"] {
  return credential[CREDENTIAL_DATA].check;
}

const EXCLUSIVE_CONNECTION = Symbol("hopwalk.exclusiveConnection");

/**
 * For `trust`, on the first proxy: nothing but this proxy can connect to the app. Use it where a
 * connection has no address to check: nginx on a Unix socket, a load balancer that invokes a function,
 * or a platform that writes the visitor's address in a header itself, such as Vercel. hopwalk cannot
 * check the promise: if anyone else can connect, they can make up the client's address. `reason` says
 * why nobody can, and `describeSettings()` prints it.
 *
 * Not for a CDN in front of an AWS Lambda function URL: anyone can call that URL without the CDN. Its
 * connection has an address, so trust the CDN by its ranges.
 *
 * `STRONG` on a Unix socket. On a platform such as AWS Lambda the client is `WEAK`, unless the connection
 * says `treatAsStrong`. A TCP connection has an address and is never trusted this way: use `ipRanges`
 * there.
 */
export function exclusiveConnection<const W extends string>(
  reason: NonEmptyReason<W>,
): ExclusiveConnection {
  return Object.freeze({
    [EXCLUSIVE_CONNECTION]: validReason(reason, "exclusiveConnection"),
  }) as unknown as ExclusiveConnection;
}

function isExclusiveConnection(
  value: unknown,
): value is { readonly [EXCLUSIVE_CONNECTION]: string } {
  return typeof value === "object" && value !== null && EXCLUSIVE_CONNECTION in value;
}

/** A `trust` value after its grammar was checked. */
export type TrustPlan =
  | { readonly kind: "exclusive-connection"; readonly reason: string }
  | { readonly kind: "ranges"; readonly ranges: IpRanges }
  | {
      readonly kind: "parts";
      readonly ranges: IpRanges | undefined;
      readonly credentials: readonly CredentialImpl[];
    };

/**
 * Checks a `trust` value against the grammar. An array of strings is a range list, shared, whose empty
 * items are dropped; an array with anything else is a trust list of one or more credentials and at
 * most one `IpRanges`. An exclusive connection is never in a list, and a list holding one is
 * `CONNECTION_WITH_OTHERS` before any other code.
 */
export function planTrust(value: unknown, proxy: string): TrustPlan {
  const where = `the trust of ${proxy}`;
  if (isExclusiveConnection(value))
    return { kind: "exclusive-connection", reason: value[EXCLUSIVE_CONNECTION] };
  if (isIpRanges(value)) {
    assertTrustable(value);
    return { kind: "ranges", ranges: value };
  }
  if (isCredential(value)) return { kind: "parts", ranges: undefined, credentials: [value] };
  if (typeof value === "string") {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_TRUST,
      `${where} is one text; write a list, as in ["10.10.0.0/16"], with a text for each range`,
    );
  }
  if (!Array.isArray(value)) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_TRUST,
      `${where} must be an IpRanges, a list of ranges, a credential, a list of credentials with at most one IpRanges, or exclusiveConnection("reason")`,
    );
  }
  if (value.some(isExclusiveConnection)) {
    throw new HopwalkConfigError(
      ConfigErrorCode.CONNECTION_WITH_OTHERS,
      `${where}: exclusiveConnection(...) is never in a list; it stands alone, and defineProxy combines it through at.all`,
    );
  }
  const strings = value.filter((item): item is string => typeof item === "string");
  if (strings.length === value.length) {
    if (strings.every((item) => trimSpacesAndTabs(item) === "")) {
      throw new HopwalkConfigError(ConfigErrorCode.EMPTY_TRUST, `${where} is an empty list`);
    }
    return { kind: "ranges", ranges: ipRanges(strings) };
  }
  if (strings.length > 0) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_TRUST,
      `${where} mixes range strings with other values; make the ranges a set with ipRanges and list the set`,
    );
  }
  const sets = value.filter(isIpRanges);
  const credentials = value.filter(isCredential);
  if (sets.length + credentials.length !== value.length) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_TRUST,
      `${where} holds something that is neither a credential nor an IpRanges`,
    );
  }
  if (sets.length > 1) {
    throw new HopwalkConfigError(
      ConfigErrorCode.TRUST_TWO_RANGE_SETS,
      `${where} holds two IpRanges, which would admit only addresses in both; combine them with ipRanges([a, b])`,
    );
  }
  if (credentials.length === 0) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_TRUST,
      `${where} is a trust list without a credential; pass the IpRanges alone, without a list`,
    );
  }
  for (const set of sets) assertTrustable(set);
  return { kind: "parts", ranges: sets[0], credentials };
}

/** The ranges outside which this plan never passes, whatever else it asks for. */
export function requiredRanges(plan: TrustPlan | undefined): IpRanges | undefined {
  return plan === undefined || plan.kind === "exclusive-connection" ? undefined : plan.ranges;
}

/** The credential names a plan holds, unscoped. */
export function credentialNames(plan: TrustPlan): readonly string[] {
  return plan.kind === "parts" ? plan.credentials.map(({ name }) => name) : [];
}

/** The assurances a proxy trusted by this plan can have. Used to say which ones a chain can reach. */
export function trustAssurances(
  plan: TrustPlan,
  treatAsStrong: string | undefined,
): readonly Assurance[] {
  if (treatAsStrong !== undefined) return [Assurance.STRONG];
  switch (plan.kind) {
    case "ranges":
      return [
        readRangesData(plan.ranges).exclusive === undefined ? Assurance.WEAK : Assurance.STRONG,
      ];
    case "exclusive-connection":
    case "parts":
      return [Assurance.STRONG];
  }
}

/** One line for `describeSettings()`: the check and what its assurance rests on. */
export function describeTrust(
  plan: TrustPlan,
  treatAsStrong: string | undefined,
  scope: string,
): string {
  const text = describePlan(plan, scope);
  return treatAsStrong === undefined ? text : `${text}; treated as strong: ${treatAsStrong}`;
}

function describePlan(plan: TrustPlan, scope: string): string {
  switch (plan.kind) {
    case "exclusive-connection":
      return `an exclusive connection: ${Assurance.STRONG}, because ${plan.reason}`;
    case "ranges":
      return describeSet(plan.ranges);
    case "parts": {
      const names = plan.credentials.map(({ name }) => `${scope}.${name}`).join(", ");
      return `${plan.ranges === undefined ? "" : `${describeSet(plan.ranges)}, and `}credential ${names}: ${Assurance.STRONG}, resting on the credential`;
    }
  }
}

function describeSet(set: IpRanges): string {
  const { exclusive } = readRangesData(set);
  return exclusive === undefined
    ? `ranges ${describeRanges(set)}, shared: ${Assurance.WEAK}`
    : `ranges ${describeRanges(set)}, exclusive: ${Assurance.STRONG}, because ${exclusive}`;
}
