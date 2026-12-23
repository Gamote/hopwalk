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
  /**
   * The framework trusts a number of proxies without checking who connects, so its own client address,
   * such as Express's `req.ip`, may be a proxy's or one that the visitor chose. The adapter's `resolve`
   * is not affected.
   */
  FRAMEWORK_COUNTS_PROXIES: "FRAMEWORK_COUNTS_PROXIES",
  /** The adapter is registered after the routes, or not at all. `resolve` still works, unless the client already left. */
  ADAPTER_REGISTERED_LATE: "ADAPTER_REGISTERED_LATE",
  /**
   * An adapter's `resolve` was given something that isn't a request of its framework, or `Hopwalk`'s own
   * something that isn't an input, such as `undefined`. The result has no visitor.
   */
  INPUT_UNREADABLE: "INPUT_UNREADABLE",
  /**
   * `visitor` or `clientWith` asks for an assurance that these settings or this connection cannot give,
   * or not to those who come through one proxy, or that a proxy's `trust` function did not give, so it
   * gives nothing.
   */
  ASSURANCE_UNREACHABLE: "ASSURANCE_UNREACHABLE",
  /**
   * A function of yours failed while a request was resolved: a proxy's `trust` or `read`, an adapter's
   * `input`, the headers' `get`. The warning's `error` says why.
   */
  UNEXPECTED_ERROR: "UNEXPECTED_ERROR",
  /**
   * An address looks like that of a proxy the settings don't name, the only one or one further out, so
   * every visitor gets it. It is given only as `WEAK`.
   */
  PROXY_NOT_IN_SETTINGS: "PROXY_NOT_IN_SETTINGS",
  /**
   * A proxy sent fewer addresses in `X-Forwarded-For` than its `forwardedFor` says, so a visitor who
   * writes the header can choose the address that is read.
   */
  FORWARDED_FOR_TOO_HIGH: "FORWARDED_FOR_TOO_HIGH",
  /** More than half of the requests that named a visitor in a header ended without an address. */
  MOST_REQUESTS_WITHOUT_ADDRESS: "MOST_REQUESTS_WITHOUT_ADDRESS",
  /**
   * The app asked for `protocol`, and the proxy that should say it didn't, or another one overwrote its
   * header.
   */
  PROTOCOL_MISSING: "PROTOCOL_MISSING",
  /** The app asked for `host`, and the settings don't say which names it has. */
  HOSTS_MISSING: "HOSTS_MISSING",
  /** `secretHeader` was given no secret, so its proxy is never trusted. */
  SECRET_MISSING: "SECRET_MISSING",
  /** `secretHeader` was given a secret with fewer than 12 characters, which is easy to guess. */
  SECRET_TOO_SHORT: "SECRET_TOO_SHORT",
  /** `rateLimitKey` was given a size that no network has, and counts as if it had been left out. */
  RATE_LIMIT_SIZE_INVALID: "RATE_LIMIT_SIZE_INVALID",
} as const;
export type WarningCode = (typeof WarningCode)[keyof typeof WarningCode];

/**
 * A warning, through `onWarning`, or `console.warn` without it: once per code per instance, or once for
 * each function, proxy or size that the message names. `MOST_REQUESTS_WITHOUT_ADDRESS` comes again, at most every
 * ten minutes, for as long as it is true.
 */
export interface HopwalkWarning {
  readonly code: WarningCode;
  /** What to change, with a link to the code in the documentation. */
  readonly message: string;
  /** With `UNEXPECTED_ERROR`, the error. Its text can hold parts of the request, so `message` leaves it out. */
  readonly error?: unknown;
}

/** Sends warnings through `onWarning` or `console.warn`, and remembers those that come once. */
export class Warnings {
  private readonly seen = new Set<string>();
  private readonly onWarning: ((warning: HopwalkWarning) => void) | undefined;

  constructor(onWarning: ((warning: HopwalkWarning) => void) | undefined) {
    this.onWarning = onWarning;
  }

  warn(code: WarningCode, message: string): void {
    this.once(code, { code, message: withCodeLink(message, code) });
  }

  /** Warns once for each `place`, such as a proxy. The message is written only when it is sent. */
  warnAt(place: string, code: WarningCode, message: () => string): void {
    const key = `${code} ${place}`;
    if (!this.seen.has(key)) this.once(key, { code, message: withCodeLink(message(), code) });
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
    this.send(warning);
  }

  /** Sends a warning every time. */
  send(warning: HopwalkWarning): void {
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
