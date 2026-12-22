import { Assurance } from "./assurance.js";
import { type ClientAddress, vouchedIp } from "./client-address.js";
import { ConfigErrorCode, HopwalkConfigError } from "./config-error.js";
import type { Engine } from "./engine.js";
import { ipNetwork } from "./ip-network.js";
import { type IpRanges, ipRanges, isIpRanges } from "./ip-ranges.js";

/** Why `allowOnly` or `allowAllExcept` refused a request. */
export const AccessRefusedReason = {
  /** A check failed on the way, so hopwalk doesn't know who the visitor is. */
  NO_VISITOR: "NO_VISITOR",
  /** The visitor's address is only `WEAK`, and the list asks for `STRONG`. */
  TOO_WEAK: "TOO_WEAK",
  /** The visitor's address isn't in the list of `allowOnly`. */
  NOT_IN_LIST: "NOT_IN_LIST",
  /** The visitor's address is in the list of `allowAllExcept`. */
  BLOCKED: "BLOCKED",
} as const;
export type AccessRefusedReason = (typeof AccessRefusedReason)[keyof typeof AccessRefusedReason];

/**
 * What a request ends with that `allowOnly` or `allowAllExcept` refused. Fastify and Express answer it with
 * 403 and the word "Forbidden". The reason and the address are for the log.
 */
export class AccessRefusedError extends Error {
  readonly status = 403;
  /** The same as `status`, because some error handlers read only one of the two. */
  readonly statusCode = 403;
  /** Tells an error handler that the visitor may read the message. */
  readonly expose = true;
  readonly reason: AccessRefusedReason;
  /**
   * The last address that hopwalk could believe; undefined when there is none, or when a proxy objected to
   * it. Somebody may have made up a `WEAK` one, so never block an address only because it is here.
   */
  readonly clientIp: string | undefined;

  constructor(reason: AccessRefusedReason, clientIp: string | undefined) {
    super("Forbidden");
    this.name = "AccessRefusedError";
    this.reason = reason;
    this.clientIp = clientIp;
    // Express prints every error, and scanners cause many, so a line has to be enough.
    this.stack = `AccessRefusedError: Forbidden (${reason})`;
  }
}

export interface AllowOnlyOptions {
  /** How strong an address has to be to get in. Default `STRONG`, whatever the settings say. */
  readonly minimumAssurance?: Assurance | undefined;
}

/** Gives the error to end a request with, or undefined for one that may go on. */
type AccessCheck = (result: ClientAddress) => AccessRefusedError | undefined;

/** A list as one set. A set is taken as it is, so that a change to it counts from the next request on. */
function toSet(ranges: readonly (string | IpRanges)[] | IpRanges): IpRanges {
  return isIpRanges(ranges) ? ranges : ipRanges(ranges);
}

/** With these, `ipNetwork` gives the address alone, and for one of `64:ff9b::/96` the IPv4 address in it. */
const WHOLE_ADDRESS = { ipv4: 32, ipv6: 128 };

function isListed(list: IpRanges, ip: string): boolean {
  return list.has(ip) || list.has(ipNetwork(ip, WHOLE_ADDRESS) ?? ip);
}

export function allowOnly(
  engine: Engine,
  ranges: readonly (string | IpRanges)[] | IpRanges,
  options: AllowOnlyOptions | undefined,
): AccessCheck {
  const list = toSet(ranges);
  const minimumAssurance = options?.minimumAssurance ?? Assurance.STRONG;
  if (minimumAssurance !== Assurance.STRONG && minimumAssurance !== Assurance.WEAK)
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      "minimumAssurance of allowOnly takes Assurance.STRONG or Assurance.WEAK",
    );
  if (minimumAssurance === Assurance.STRONG)
    engine.requireStrong(
      "allowOnly lets in only visitors with a STRONG address",
      "If WEAK is enough for what the list protects, write allowOnly(list, { minimumAssurance: Assurance.WEAK })",
    );
  return (result) => {
    const visitor = result.fullyTrusted ? result.client : undefined;
    if (visitor === undefined)
      return new AccessRefusedError(AccessRefusedReason.NO_VISITOR, vouchedIp(result));
    if (minimumAssurance === Assurance.STRONG && visitor.assurance !== Assurance.STRONG)
      return new AccessRefusedError(AccessRefusedReason.TOO_WEAK, visitor.ip);
    if (!isListed(list, visitor.ip))
      return new AccessRefusedError(AccessRefusedReason.NOT_IN_LIST, visitor.ip);
    return undefined;
  };
}

export function allowAllExcept(ranges: readonly (string | IpRanges)[] | IpRanges): AccessCheck {
  const list = toSet(ranges);
  return (result) => {
    const visitor = result.fullyTrusted ? result.client : undefined;
    if (visitor === undefined)
      return new AccessRefusedError(AccessRefusedReason.NO_VISITOR, vouchedIp(result));
    if (isListed(list, visitor.ip))
      return new AccessRefusedError(AccessRefusedReason.BLOCKED, visitor.ip);
    return undefined;
  };
}
