import { Assurance } from "./assurance.js";
import { Call, callUser, type Pending, type ProxyEnv } from "./call-user.js";
import {
  ConnectionKind,
  type HopwalkInput,
  type NeedsRequest,
  type TrustConnection,
} from "./input.js";
import { formatAddress } from "./ip-parse.js";
import {
  assertTrustable,
  type IpRanges,
  isIpRanges,
  readRangesData,
  setContains,
  validReason,
} from "./ip-ranges.js";
import type { NonEmptyReason, UnionToIntersection } from "./literal-checks.js";
import { warnAboutSecrets } from "./secret-header.js";
import { StopReason } from "./stop-reason.js";

declare const CHECK_BRAND: unique symbol;

declare const REJECTED_BRAND: unique symbol;

/** A passed check, made only by the check context; it counts only in the call whose context made it. */
export interface Trusted<in Req = unknown> {
  readonly [CHECK_BRAND]: { readonly request: (request: Req) => void };
}

/** What `reject(reason)` returns: a rejection only `check` may return, counted only in the call whose context made it. */
export interface Rejected {
  readonly [REJECTED_BRAND]: true;
}

type AnyCheck = Trusted<never> | undefined;
type RequestOfChecks<Cs extends readonly AnyCheck[]> = UnionToIntersection<
  Cs[number] extends infer C ? (C extends Trusted<infer R> ? NeedsRequest<R> : never) : never
>;

/** The context a proxy's `check` receives. It holds no header text: a value an outsider can send never decides a check. */
export interface TrustContext<
  Codes extends string,
  Reasons extends string,
  Credentials extends string,
> {
  /** The current address: the connection's, or the last trusted proxy's report. */
  readonly address: string | undefined;
  /** How the request reached the app, without the PROXY protocol source. */
  readonly connection: TrustConnection;
  /** Whether the current address is the connection's: no proxy before this one was used. */
  readonly isFirst: boolean;
  /** Trusted when the current address is in the set: `STRONG` for an exclusive set, `WEAK` otherwise. */
  inRanges(set: IpRanges): Trusted | undefined;
  /**
   * The app's promise that nothing but this proxy can connect, as with `exclusiveConnection(reason)` in
   * `trust`. Only while `isFirst`: `STRONG` on a Unix socket or a platform, never trusted over TCP. On a
   * platform the client is still `WEAK`, unless the connection says `treatAsStrong`.
   */
  exclusiveConnection(): Trusted | undefined;
  /** `STRONG`. Only a name declared in `credentials`, once per request; only a return of exactly `true` passes. */
  credential<Req = unknown>(
    name: Credentials,
    check: (input: HopwalkInput<Req>) => boolean,
  ): Trusted<Req> | undefined;
  /** Trusted when every part is trusted, with the assurance of the strongest part. At least one part. */
  all<const Cs extends readonly [AnyCheck, ...AnyCheck[]]>(
    ...checks: Cs
  ): Trusted<RequestOfChecks<Cs>> | undefined;
  /** The app's declaration that this check is `STRONG`. The reason is for whoever reads the code: nothing prints it. */
  treatAsStrong<const W extends string, Req>(
    reason: NonEmptyReason<W>,
    check: Trusted<Req> | undefined,
  ): Trusted<Req> | undefined;
  /** A rejection with a declared reason, or `NOT_TRUSTED`. */
  reject(reason: Reasons | typeof StopReason.NOT_TRUSTED): Rejected;
  anomaly(code: Codes): void;
}

/**
 * The function form of `trust`: is this really that component? It returns a `Trusted` its context made,
 * a `Rejected` with a declared reason, or undefined for not trusted.
 */
export type TrustFunction<
  Codes extends string,
  Reasons extends string,
  Credentials extends string,
  Req = unknown,
> = (at: TrustContext<Codes, Reasons, Credentials>) => Trusted<Req> | Rejected | undefined;

export type TrustDecision =
  | {
      readonly kind: "trusted";
      readonly assurance: Assurance;
      readonly pending: readonly Pending[];
    }
  | { readonly kind: "rejected"; readonly reason: string; readonly pending: readonly Pending[] }
  | { readonly kind: "failed"; readonly pending: readonly Pending[] };

const strongest = (a: Assurance, b: Assurance): Assurance =>
  a === Assurance.STRONG || b === Assurance.STRONG ? Assurance.STRONG : Assurance.WEAK;

/** Runs a proxy's check. A header source that breaks its contract throws out of here. */
export function runCheck(env: ProxyEnv): TrustDecision {
  const call: Call = new Call(env, "trust");
  const checks = new WeakMap<object, Assurance>();
  const rejections = new WeakMap<object, string>();
  const used = new Set<string>();
  const { state, def } = env;
  const made = (assurance: Assurance): Trusted => {
    const check = {} as Trusted;
    checks.set(check, assurance);
    return check;
  };
  const readAssurance = (check: unknown): Assurance => {
    const assurance = typeof check === "object" && check !== null ? checks.get(check) : undefined;
    return assurance ?? call.violate("a check made by another call");
  };
  const address = env.address === undefined ? undefined : formatAddress(env.address);
  const context = {
    address,
    connection: state.checkConnection,
    isFirst: env.isFirst,
    inRanges(set: IpRanges): Trusted | undefined {
      if (!isIpRanges(set)) call.violate("inRanges takes an IpRanges");
      try {
        assertTrustable(set);
      } catch (error) {
        call.violate(error instanceof Error ? error.message : "a set too wide to trust");
      }
      if (env.address === undefined || !setContains(set, env.address)) return undefined;
      return made(readRangesData(set).exclusive === undefined ? Assurance.WEAK : Assurance.STRONG);
    },
    exclusiveConnection(): Trusted | undefined {
      if (!env.isFirst) call.violate("exclusiveConnection on a proxy that is not first");
      const { kind } = state.start;
      return kind === ConnectionKind.UNIX_SOCKET || kind === ConnectionKind.PLATFORM
        ? made(Assurance.STRONG)
        : undefined;
    },
    credential<Req>(
      name: string,
      check: (input: HopwalkInput<Req>) => boolean,
    ): Trusted<Req> | undefined {
      if (!def.credentials.includes(name)) call.violate(`the credential ${name} is not declared`);
      if (used.has(name)) call.violate(`the credential ${name} was called twice`);
      if (typeof check !== "function") call.violate(`the credential ${name} needs a function`);
      used.add(name);
      const passed = runCredential(env, name, check as (input: HopwalkInput) => unknown, call);
      return passed ? made(Assurance.STRONG) : undefined;
    },
    all(...parts: readonly (Trusted<never> | undefined)[]) {
      let assurance: Assurance | undefined;
      for (const part of parts) {
        if (part === undefined) return undefined;
        const partAssurance = readAssurance(part);
        assurance = assurance === undefined ? partAssurance : strongest(assurance, partAssurance);
      }
      return assurance === undefined ? undefined : made(assurance);
    },
    treatAsStrong<W extends string, Req>(
      reason: W,
      check: Trusted<Req> | undefined,
    ): Trusted<Req> | undefined {
      try {
        validReason(reason, `treatAsStrong in ${def.name}`);
      } catch {
        call.violate("treatAsStrong needs a reason that is not an address or a range");
      }
      if (check === undefined) return undefined;
      readAssurance(check);
      return made(Assurance.STRONG);
    },
    reject(reason: string): Rejected {
      if (reason !== StopReason.NOT_TRUSTED && !def.reasons.has(reason))
        call.violate(`the reason ${reason} is not declared`);
      const rejected = {} as Rejected;
      rejections.set(rejected, reason);
      return rejected;
    },
    anomaly(code: string): void {
      call.anomaly(code);
    },
  };

  warnAboutSecrets(def, state.warnings);
  const result = callUser(state, call.what, () => def.check(context));
  if (!result.ok || call.violation || call.failed) return { kind: "failed", pending: call.pending };
  const { value } = result;
  if (value === undefined)
    return { kind: "rejected", reason: StopReason.NOT_TRUSTED, pending: call.pending };
  if (typeof value === "object" && value !== null) {
    const assurance = checks.get(value);
    if (assurance !== undefined) return { kind: "trusted", assurance, pending: call.pending };
    const reason = rejections.get(value);
    if (reason !== undefined) return { kind: "rejected", reason, pending: call.pending };
  }
  call.wrongValue("undefined or a check made in this call, such as at.inRanges(set)");
  return { kind: "failed", pending: call.pending };
}

function runCredential(
  { state, def }: ProxyEnv,
  name: string,
  check: (input: HopwalkInput) => unknown,
  call: Call,
): boolean {
  const result = callUser(state, `the credential ${name} of ${def.name}`, () =>
    check(state.userInput),
  );
  if (!result.ok) {
    call.failed = true;
    return false;
  }
  return result.value === true;
}
