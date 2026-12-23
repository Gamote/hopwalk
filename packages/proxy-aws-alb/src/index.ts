import {
  type CheckTrust,
  ConfigErrorCode,
  defineProxy,
  type Edge,
  HopwalkConfigError,
  type HopwalkProxy,
  type NonEmptyReason,
  type ProxyExtra,
  type RequestOfTrust,
  type RequiredOption,
  type Trust,
  WhenNotFirst,
} from "hopwalk";

/** The User-Agent of an Application Load Balancer's health checks. */
const HEALTH_CHECKER = "ELB-HealthChecker/2.0";

/**
 * An AWS Application Load Balancer. Reads the one X-Forwarded-For entry it appends, which needs the
 * load balancer's `append` mode, AWS's default: in `preserve` mode a client's own entry would be read,
 * so pin `append` in the infrastructure. When it is the first proxy, its health checks
 * (`User-Agent: ELB-HealthChecker/2.0` with no X-Forwarded-For) give the node's address, tagged as
 * infrastructure. `trust` is usually its subnets, declared exclusive with the reason that nothing
 * else can reach the app's port from them. Not for a Network Load Balancer: one that keeps the
 * client's address needs no proxy, and one with the PROXY protocol is `proxy({ reads: { proxyProtocol: true } })`.
 */
export function awsAlb<
  const C extends Trust,
  const N extends string = "aws-alb",
  const W extends string = never,
>(
  // Apart from the rest, so that a missing or misspelt option is named in the compile error.
  options: {
    /** Default `"aws-alb"`. */
    readonly name?: N | undefined;
  } & {
    /**
     * How the load balancer is trusted: usually `ipRanges(subnets, { exclusive: "reason" })`, or
     * `exclusiveConnection("reason")` when it invokes a function.
     */
    readonly trust: C & CheckTrust<C>;
    /**
     * Accept a port after the address it reports, and drop it. Only for a load balancer that appends the
     * client's port (`routing.http.xff_client_port.enabled`): an IPv6 address without brackets that could
     * end in a port is refused.
     */
    readonly allowPort?: boolean | undefined;
    /**
     * When it is the outermost proxy: `true` for an internet-facing one, `{ allowPrivate: true }` for an
     * internal one. Left out, a private address it reports is accepted as the client.
     */
    readonly edge?: Edge | undefined;
    /**
     * Whether every request must come through this proxy, default true: a request that skips
     * it is then not fully trusted. With `false`, a mistyped range in `trust` can return the proxy's
     * own address as the visitor's, fully trusted: see {@link RequiredOption}.
     */
    readonly required?: RequiredOption | undefined;
    /**
     * One or more load balancers in the ranges of `trust`, one behind the other: an address there that one
     * reports is the next of them. Only with a `trust` of ranges alone. The client is `WEAK`, unless
     * `treatAsStrong` says that nothing but these load balancers has an address there.
     */
    readonly repeats?: boolean | undefined;
    /**
     * The app's declaration that this proxy is `STRONG`, with the reason `describeSettings()` prints. For
     * proof hopwalk cannot see, such as a client certificate that only this proxy has, checked before the
     * request reaches the app. When nothing else can use the proxy's private ranges, declare it on them
     * instead: `ipRanges(ranges, { exclusive: "reason" })`.
     */
    readonly treatAsStrong?: NonEmptyReason<W> | undefined;
  },
): HopwalkProxy<NoInfer<N>, undefined, ProxyExtra<C, NoInfer<N>>, RequestOfTrust<C>> {
  const {
    trust,
    allowPort = false,
    edge,
    required,
    repeats,
    treatAsStrong,
    name = "aws-alb",
  } = options;
  if (typeof allowPort !== "boolean")
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `allowPort of ${String(name)} must be a boolean`,
    );
  return defineProxy({
    name: name as N,
    reads: { forwardedFor: 1, protocol: "x-forwarded-proto", appendsForwarded: false },
    trust,
    treatAsStrong,
    healthCheck: { userAgent: HEALTH_CHECKER, whenNotFirst: WhenNotFirst.IGNORE },
    edge,
    required,
    repeats,
    read: (at) => at.forwardedFor(1, { allowPort }),
  });
}
