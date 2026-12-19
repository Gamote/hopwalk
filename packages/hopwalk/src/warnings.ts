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
} as const;
export type WarningCode = (typeof WarningCode)[keyof typeof WarningCode];

/** A warning: once per code per instance, through `onWarning`, or `console.warn` without it. */
export interface HopwalkWarning {
  readonly code: WarningCode;
  readonly message: string;
}

/** Warnings, once per code per instance, through `onWarning` or `console.warn`. */
export class Warnings {
  private readonly seen = new Set<WarningCode>();
  private readonly onWarning: ((warning: HopwalkWarning) => void) | undefined;

  constructor(onWarning: ((warning: HopwalkWarning) => void) | undefined) {
    this.onWarning = onWarning;
  }

  warn(code: WarningCode, message: string): void {
    if (this.seen.has(code)) return;
    this.seen.add(code);
    try {
      if (this.onWarning === undefined) console.warn(`${message} (${code})`);
      else this.onWarning({ code, message });
    } catch {
      // A warning handler that throws must not fail the request that caused the warning.
    }
  }
}
