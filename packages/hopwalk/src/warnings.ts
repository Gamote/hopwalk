import { withCodeLink } from "./docs-links.js";

// The one global the shipped code uses; it is compiled without the types of any platform.
declare const console: { warn(message: string): void };

/** The code of a warning passed to `onWarning`. */
export const WarningCode = {
  /**
   * The framework trusts every proxy, so its own client address, such as Fastify's `request.ip`, may be
   * whatever the client sends. The adapter's `resolve` is not affected.
   */
  FRAMEWORK_TRUSTS_EVERY_PROXY: "FRAMEWORK_TRUSTS_EVERY_PROXY",
  /** The adapter is registered after the routes, or not at all. `resolve` still works, unless the client already left. */
  ADAPTER_REGISTERED_LATE: "ADAPTER_REGISTERED_LATE",
  /** `clientWith` asks for an assurance these settings or this connection cannot give, so it gives nothing. */
  ASSURANCE_UNREACHABLE: "ASSURANCE_UNREACHABLE",
  /**
   * A function of yours failed while a request was resolved: a proxy's `trust` or `read`, an adapter's
   * `input`, the headers' `get`. The warning's `error` says why.
   */
  UNEXPECTED_ERROR: "UNEXPECTED_ERROR",
} as const;
export type WarningCode = (typeof WarningCode)[keyof typeof WarningCode];

/**
 * A warning, through `onWarning`, or `console.warn` without it: once per code per instance, and
 * `UNEXPECTED_ERROR` once for each function that failed.
 */
export interface HopwalkWarning {
  readonly code: WarningCode;
  /** What to change, with a link to the code in the documentation. */
  readonly message: string;
  /** With `UNEXPECTED_ERROR`, the error. Its text can hold parts of the request, so `message` leaves it out. */
  readonly error?: unknown;
}

/** Sends each warning once, through `onWarning` or `console.warn`. */
export class Warnings {
  private readonly seen = new Set<string>();
  private readonly onWarning: ((warning: HopwalkWarning) => void) | undefined;

  constructor(onWarning: ((warning: HopwalkWarning) => void) | undefined) {
    this.onWarning = onWarning;
  }

  warn(code: WarningCode, message: string): void {
    this.once(code, { code, message: withCodeLink(message, code) });
  }

  /** Reports an error that the result shows only as a code. `what` names the function that failed. */
  failed(what: string, error: unknown): void {
    const code = WarningCode.UNEXPECTED_ERROR;
    const message = `hopwalk: ${what} failed; to see why, read the warning's error in onWarning`;
    this.once(`${code} ${what}`, { code, message: withCodeLink(message, code), error });
  }

  private once(key: string, warning: HopwalkWarning): void {
    if (this.seen.has(key)) return;
    this.seen.add(key);
    try {
      if (this.onWarning === undefined) {
        console.warn(`${warning.message} (${warning.code})`);
        return;
      }
      const returned: unknown = this.onWarning(warning);
      Promise.resolve(returned).catch(() => undefined);
    } catch {
      // A warning handler that fails must not fail the request that caused the warning.
    }
  }
}
