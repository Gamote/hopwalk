/** Why the walk stopped. A proxy may register reasons of its own beside these, never one of these. */
export const StopReason = {
  /** The connection has no address, and no proxy gave one, such as when the client already left. No client. */
  NO_CONNECTION: "NO_CONNECTION",
  /**
   * The request did not come through this proxy, or its `trust` is set wrong. `client` is whoever
   * connected in its place; `clientWith` gives it only when the proxy is not required.
   */
  NOT_TRUSTED: "NOT_TRUSTED",
  /** This proxy did not send the header it reports the client in. No client. */
  REPORT_MISSING: "REPORT_MISSING",
  /** What this proxy reported is not one address it may report. No client. */
  REPORT_INVALID: "REPORT_INVALID",
  /** More than one member of this `oneOf` is trusted. No client. */
  AMBIGUOUS_PROXY: "AMBIGUOUS_PROXY",
  /** This proxy made the request itself: its health check. `clientWith` gives nothing. */
  STARTED_AT_PROXY: "STARTED_AT_PROXY",
  /** The input could not be read. No client. */
  INTERNAL_ERROR: "INTERNAL_ERROR",
} as const;
export type StopReason = (typeof StopReason)[keyof typeof StopReason];
