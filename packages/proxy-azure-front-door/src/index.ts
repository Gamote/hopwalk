import {
  type CheckTrust,
  ConfigErrorCode,
  type CredentialsOfTrust,
  defineProxy,
  HopwalkConfigError,
  type HopwalkProxy,
  type NonEmptyReason,
  type RequestOfTrust,
  type RequiredOption,
  type ScopedCredentials,
  type Trust,
  WhenNotFirst,
} from "hopwalk";

/** The User-Agent of Front Door's health checks. */
const HEALTH_PROBE = "Edge Health Probe";

const PROFILE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * Azure Front Door in front of the app, the outermost proxy. Reads the one X-Forwarded-For entry it
 * appends, and only on a request that carries the ID of your own profile: with another ID or none, a
 * visitor's request has no client and the stop reason `OTHER_PROFILE`. The ID is no secret, and every Front Door
 * customer's traffic leaves from the ranges of `azureFrontDoorRanges` in
 * `@hopwalk/ranges-azure-front-door`, so `WEAK` on them. The way to `STRONG` is
 * `[ipRanges(azureFrontDoorRanges), secretHeader("x-...", secret)]` with a header that a rule of your
 * profile overwrites. When it is the first proxy, its health checks (`User-Agent: Edge Health Probe` with
 * neither X-Forwarded-For nor X-Azure-SocketIP) give the address of Front Door, tagged as infrastructure.
 */
export function azureFrontDoor<
  const C extends Trust,
  const N extends string = "azure-front-door",
  const W extends string = never,
>(
  // Apart from the rest, so that a missing or misspelt option is named in the compile error.
  options: {
    /** Default `"azure-front-door"`. */
    readonly name?: N | undefined;
  } & {
    /**
     * How Front Door is trusted: `azureFrontDoorRanges`, or a list of `ipRanges(azureFrontDoorRanges)` and
     * a `credential`. Never a check of the ID, not even beside the list: strangers can know it, and it
     * would make their address `STRONG`.
     */
    readonly trust: C & CheckTrust<C>;
    /**
     * The Front Door ID of your profile, as its overview page in the Azure portal shows it. A list while
     * you move from one profile to another, for example from Front Door (classic): a request may then
     * carry any one of the IDs. Take the old ID out after the move.
     */
    readonly profileId: string | readonly string[];
    /**
     * Whether every request must come through this proxy, default true: a request that skips
     * it is then not fully trusted. With `false`, a range missing in `trust` returns the proxy's own
     * address as the visitor's, with the anomaly `HEADER_WITHOUT_ITS_PROXY`: see {@link RequiredOption}.
     */
    readonly required?: RequiredOption | undefined;
    /**
     * The app's declaration that this proxy is `STRONG`, with the reason `describeSettings()` prints. For
     * proof hopwalk cannot see, such as a secret checked before the request reaches the app.
     * When nothing else can use the proxy's private ranges, as with Private Link, declare it on them
     * instead: `ipRanges(ranges, { exclusive: "reason" })`.
     */
    readonly treatAsStrong?: NonEmptyReason<W> | undefined;
  },
): HopwalkProxy<
  NoInfer<N>,
  undefined,
  {
    readonly codes: Record<never, never>;
    readonly reasons: "OTHER_PROFILE";
    readonly credentials: ScopedCredentials<NoInfer<N>, CredentialsOfTrust<C>>;
  },
  RequestOfTrust<C>
> {
  const { trust, profileId, required, treatAsStrong, name = "azure-front-door" } = options;
  const ids: unknown[] = Array.isArray(profileId) ? profileId : [profileId];
  const ownIds = new Set(ids.map((id) => (typeof id === "string" ? id.toLowerCase() : "")));
  if (ownIds.size === 0 || ![...ownIds].every((id) => PROFILE_ID.test(id)))
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `profileId of ${String(name)} is the Front Door ID of your profile, such as a0a0a0a0-bbbb-cccc-dddd-e1e1e1e1e1e1, or a list of one or more such IDs`,
    );
  return defineProxy({
    name: name as N,
    reads: {
      // Not read. Its name lets the result say that a request came through Front Door from an address
      // that `trust` lacks. The ID isn't the one named, because health checks carry it as well.
      headers: ["x-azure-socketip"],
      values: ["x-azure-fdid"],
      forwardedFor: 1,
      protocol: "x-forwarded-proto",
      host: "x-forwarded-host",
    },
    reasons: ["OTHER_PROFILE"],
    trust,
    treatAsStrong,
    healthCheck: { userAgent: HEALTH_PROBE, whenNotFirst: WhenNotFirst.IGNORE },
    edge: true,
    required,
    read: (at) =>
      ownIds.has(at.value("x-azure-fdid")?.toLowerCase() ?? "")
        ? at.forwardedFor(1)
        : at.stop("OTHER_PROFILE"),
  });
}
