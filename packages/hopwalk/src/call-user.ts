import type { AnomalyClass } from "./anomalies.js";
import type { ProxyDef } from "./define-proxy.js";
import type { IpBytes } from "./ip-parse.js";
import type { RequestState } from "./request-state.js";

/** A context method called outside the proxy's declarations. The call then fails whatever the function returns, even if it caught this exception. */
export class DeclarationViolationError extends Error {
  constructor(message: string) {
    super(`hopwalk: ${message}`);
    this.name = "DeclarationViolationError";
  }
}

/** What a proxy call needs from the walk. */
export interface ProxyEnv {
  readonly state: RequestState;
  readonly def: ProxyDef;
  readonly address: IpBytes | undefined;
  readonly isFirst: boolean;
}

export interface Pending {
  readonly code: string;
  readonly class: AnomalyClass;
}

type UserOutcome =
  { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: unknown };

/**
 * The outcome of one call of user code, named by `what`: its value, or a throw or a promise, which is
 * reported. A header source that broke its contract during the call throws out of here, even when the
 * user code caught its exception.
 */
export function callUser(state: RequestState, what: string, run: () => unknown): UserOutcome {
  const outcome = settle(what, run);
  state.throwIfHeadersFailed();
  if (!outcome.ok) state.warnings.failed(what, outcome.error);
  return outcome;
}

function settle(what: string, run: () => unknown): UserOutcome {
  try {
    const value = run();
    if (
      ((typeof value === "object" && value !== null) || typeof value === "function") &&
      "then" in value &&
      typeof value.then === "function"
    ) {
      value.then(undefined, () => undefined);
      return {
        ok: false,
        error: new TypeError(`${what} returned a promise, which hopwalk doesn't wait for`),
      };
    }
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error };
  }
}

export class Call {
  violation = false;
  failed = false;
  readonly pending: Pending[] = [];
  /** The function called, as a warning names it. */
  readonly what: string;
  protected readonly env: ProxyEnv;

  constructor(env: ProxyEnv, kind: "trust" | "read" | "view" | "protocol") {
    this.env = env;
    this.what = `the ${kind} function of ${env.def.name}`;
  }

  violate(message: string): never {
    this.violation = true;
    const error = new DeclarationViolationError(`${this.env.def.name}: ${message}`);
    // Reported here too, since the function may catch it.
    this.env.state.warnings.failed(this.what, error);
    throw error;
  }

  /** Reports that the function returned something its context didn't make. */
  wrongValue(expected: string): void {
    this.env.state.warnings.failed(
      this.what,
      new TypeError(`${this.what} must return ${expected}`),
    );
  }

  /** The lower-case name of a header the proxy declared in `reads.headers`, or also in `reads.values`. */
  header(name: unknown, alsoValues: boolean): string {
    const lower = typeof name === "string" ? name.toLowerCase() : "";
    const { headers, values } = this.env.def.reads;
    if (!headers.includes(lower) && !(alsoValues && values.includes(lower)))
      this.violate(
        `the header ${String(name)} is not declared${alsoValues ? "" : " in reads.headers"}`,
      );
    return lower;
  }

  anomaly(code: string): void {
    const anomalyClass = this.env.def.anomalies.get(code);
    if (anomalyClass === undefined) this.violate(`the code ${code} is not registered`);
    this.pending.push({ code, class: anomalyClass });
  }
}
