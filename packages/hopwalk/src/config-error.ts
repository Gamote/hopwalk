import { withCodeLink } from "./docs-links.js";

/** The code of a `HopwalkConfigError`: configuration that is valid syntax and wrong in meaning. */
export const ConfigErrorCode = {
  INVALID_RANGE: "INVALID_RANGE",
  RANGE_TOO_WIDE: "RANGE_TOO_WIDE",
  EMPTY_RANGES: "EMPTY_RANGES",
  EXCLUSIVE_NOT_PRIVATE: "EXCLUSIVE_NOT_PRIVATE",
  INVALID_NAME: "INVALID_NAME",
  DUPLICATE_NAME: "DUPLICATE_NAME",
  FORWARDED_FOR_AS_SINGLE_HEADER: "FORWARDED_FOR_AS_SINGLE_HEADER",
  POSITIONAL_READ_BEYOND: "POSITIONAL_READ_BEYOND",
  HEADER_READ_BEFORE_POSITIONAL: "HEADER_READ_BEFORE_POSITIONAL",
  FIRST_PROXY_ONLY: "FIRST_PROXY_ONLY",
  CONNECTION_WITH_OTHERS: "CONNECTION_WITH_OTHERS",
  EMPTY_TRUST: "EMPTY_TRUST",
  TRUST_TWO_RANGE_SETS: "TRUST_TWO_RANGE_SETS",
  INVALID_TRUST: "INVALID_TRUST",
  CONTRADICTORY_READS: "CONTRADICTORY_READS",
  HEALTH_CHECK_WITH_PROXY_PROTOCOL: "HEALTH_CHECK_WITH_PROXY_PROTOCOL",
  ONE_OF_TOO_SMALL: "ONE_OF_TOO_SMALL",
  ONE_OF_MEMBER_REQUIRED: "ONE_OF_MEMBER_REQUIRED",
  ONE_OF_MEMBER_UNREACHABLE: "ONE_OF_MEMBER_UNREACHABLE",
  MINIMUM_ASSURANCE_UNREACHABLE: "MINIMUM_ASSURANCE_UNREACHABLE",
  INVALID_HEALTH_CHECK: "INVALID_HEALTH_CHECK",
  INVALID_REASON: "INVALID_REASON",
  CODE_CONFLICT: "CODE_CONFLICT",
  INVALID_OPTION: "INVALID_OPTION",
} as const;
export type ConfigErrorCode = (typeof ConfigErrorCode)[keyof typeof ConfigErrorCode];

/**
 * Thrown when settings, a proxy or a range set are wrong in meaning. The message starts
 * with `hopwalk:` and ends with a link to its code; `code` says which rule was broken.
 * Thrown at start, or by a function that gets a value it can never use; never because of a request.
 */
export class HopwalkConfigError extends Error {
  readonly code: ConfigErrorCode;

  constructor(code: ConfigErrorCode, message: string) {
    super(withCodeLink(message.startsWith("hopwalk:") ? message : `hopwalk: ${message}`, code));
    this.name = "HopwalkConfigError";
    this.code = code;
  }
}
