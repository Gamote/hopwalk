import type { ConfigErrorCode } from "./config-error.js";
import { StopReason } from "./stop-reason.js";
import type { WarningCode } from "./warnings.js";

const DOCS = "https://github.com/Gamote/hopwalk/blob/main/docs";

/** Adds to a message where the documentation explains its code. */
export function withCodeLink(message: string, code: ConfigErrorCode | WarningCode): string {
  return `${message}. See ${DOCS}/reference/codes.md#${code.toLowerCase()}`;
}

/** Where the documentation says what to do about a stop reason; undefined for a proxy's own. */
export function stopReasonLink(reason: string): string | undefined {
  if (!Object.hasOwn(StopReason, reason)) return undefined;
  return `${DOCS}/guides/troubleshooting.md#${reason.toLowerCase()}`;
}
