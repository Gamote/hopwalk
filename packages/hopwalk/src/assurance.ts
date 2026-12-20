/** How far an address can be trusted: `STRONG` is above `WEAK`. */
export const Assurance = {
  /**
   * Nobody outside the app's own setup can have made the address up, such as that of a visitor who
   * connects straight to the server. The one to ask for on an allow-list.
   */
  STRONG: "STRONG",
  /**
   * The address came through a service that others use too, such as Cloudflare or AWS Lambda. The normal
   * level there, and enough for logs and rate limits.
   */
  WEAK: "WEAK",
} as const;
export type Assurance = (typeof Assurance)[keyof typeof Assurance];
/** Whether an assurance is the one asked for or above it. */
export const isAtLeast = (assurance: Assurance, minimum: Assurance): boolean =>
  minimum === Assurance.WEAK || assurance === Assurance.STRONG;
export const weakest = (a: Assurance, b: Assurance): Assurance =>
  a === Assurance.STRONG && b === Assurance.STRONG ? Assurance.STRONG : Assurance.WEAK;
