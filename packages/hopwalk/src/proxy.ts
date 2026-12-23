import { ConfigErrorCode, HopwalkConfigError } from "./config-error.js";
import { defineProxy, type HopwalkProxy } from "./define-proxy.js";
import type { NonEmptyReason } from "./literal-checks.js";
import type { Edge, RequiredOption } from "./proxy-spec.js";
import type {
  CheckTrust,
  CredentialsOfTrust,
  RequestOfTrust,
  ScopedCredentials,
  Trust,
} from "./trust.js";

/** The forms of `reads` on `proxy`, which exclude each other, and what goes with each of them. */
export type ProxyReads = (
  | {
      /** The proxy appended this many X-Forwarded-For entries; the leftmost of them is the address it saw. */
      readonly forwardedFor: number;
      /** Declared when the proxy adds nothing to `Forwarded` and a proxy further out is read from it. */
      readonly appendsForwarded?: false | undefined;
      readonly forwarded?: undefined;
      readonly header?: undefined;
      readonly appendsForwardedFor?: undefined;
      readonly proxyProtocol?: undefined;
    }
  | {
      /**
       * The proxy added this many entries to the standard `Forwarded` header, such as
       * `for=203.0.113.7;proto=https`; the leftmost of them has the address it saw. The protocol comes
       * from the same entry, unless `protocol` names a header.
       */
      readonly forwarded: number;
      /** Declared when the proxy adds nothing to X-Forwarded-For and a proxy further out is read from it. */
      readonly appendsForwardedFor?: false | undefined;
      readonly forwardedFor?: undefined;
      readonly header?: undefined;
      readonly appendsForwarded?: undefined;
      readonly proxyProtocol?: undefined;
    }
  | {
      /** The proxy overwrites this header on every request, with a single address and nothing else. */
      readonly header: string;
      /** Declared when the proxy appends nothing to X-Forwarded-For and a proxy further out reads it by position. */
      readonly appendsForwardedFor?: false | undefined;
      /** Declared when the proxy adds nothing to `Forwarded` and a proxy further out is read from it. */
      readonly appendsForwarded?: false | undefined;
      readonly forwardedFor?: undefined;
      readonly forwarded?: undefined;
      readonly proxyProtocol?: undefined;
    }
  | {
      /** The PROXY protocol source the app passed in the connection; first proxy only. */
      readonly proxyProtocol: true;
      readonly forwardedFor?: undefined;
      readonly forwarded?: undefined;
      readonly header?: undefined;
      readonly appendsForwardedFor?: undefined;
      readonly appendsForwarded?: undefined;
    }
) & {
  /**
   * The header in which the proxy writes whether it was called over `http` or `https`, such as
   * `x-forwarded-proto`. Only for a proxy that writes it on every request, whatever the visitor sent.
   */
  readonly protocol?: string | undefined;
  /**
   * The header in which the proxy writes the name that it was asked for, such as `x-forwarded-host`. Only
   * for a proxy that sends another `Host` to the app, and that writes this header on every request.
   */
  readonly host?: string | undefined;
};

export interface ProxyExtra<C, N extends string> {
  readonly codes: Record<never, never>;
  readonly reasons: never;
  readonly credentials: ScopedCredentials<N, CredentialsOfTrust<C>>;
}

/**
 * A proxy in front of the app: nginx, an ingress, a load balancer. `reads` has no default: `header` for
 * a header the proxy overwrites on every request, `forwardedFor` for a proxy that appends to
 * X-Forwarded-For, `forwarded` for one that appends to the standard `Forwarded`. One that does not append
 * passes on what the client wrote in that header, and hopwalk would read it there. One that does several of
 * these can be read either way, unless a proxy further out is read with `forwardedFor` or `forwarded`: then
 * it is too, since its own entry stays in place otherwise and shifts every read further out.
 */
export function proxy<
  const C extends Trust,
  const N extends string = "proxy",
  const W extends string = never,
>(
  // Apart from the rest, so that a missing or misspelt option is named in the compile error.
  options: {
    /** Default `"proxy"`; two proxies need names. */
    readonly name?: N | undefined;
  } & {
    /** How the proxy is trusted: ranges, a credential, a list, or `exclusiveConnection(reason)` on the first proxy. */
    readonly trust: C & CheckTrust<C>;
    readonly reads: ProxyReads;
    /**
     * Accept a port after the address it reports, as `203.0.113.7:443` or `[2001:db8::1]:443`, and drop it.
     * Only for a proxy that sends one: an IPv6 address without brackets that could end in a port is refused.
     * `forwarded` needs no such setting.
     */
    readonly allowPort?: boolean | undefined;
    /** The proxy's own health check, by its exact `User-Agent`: its client is infrastructure, never a visitor. First proxy only. */
    readonly healthCheck?: { readonly userAgent: string } | undefined;
    /** The outermost proxy the app vouches for. Left out, a private address it reports is accepted as the client. */
    readonly edge?: Edge | undefined;
    /**
     * Whether every request must come through this proxy, default true: a request that skips
     * it is then not fully trusted. With `false`, a mistyped range in `trust` can return the proxy's
     * own address as the visitor's, fully trusted: see {@link RequiredOption}.
     */
    readonly required?: RequiredOption | undefined;
    /**
     * One or more of these proxies, one behind the other: an address it reports that is in the ranges of
     * `trust` is one more of them, and the first one outside is the client's or that of the next proxy.
     * Only with a `trust` of ranges alone and `forwardedFor: 1`. The client is `WEAK`, unless
     * `treatAsStrong` says that nothing but these proxies has an address there. The outermost of them has
     * to see the client's own address: with a node's address in its place, and the nodes in `trust`, the
     * client can make one up.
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
    name = "proxy",
    trust,
    reads,
    allowPort = false,
    healthCheck,
    edge,
    required,
    repeats,
    treatAsStrong,
  } = options;
  if (typeof allowPort !== "boolean")
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `allowPort of ${String(name)} must be a boolean`,
    );
  const forms =
    typeof reads === "object" && reads !== null
      ? [reads.forwardedFor, reads.forwarded, reads.header, reads.proxyProtocol].filter(
          (form) => form !== undefined,
        )
      : [];
  if (
    forms.length !== 1 ||
    (reads.proxyProtocol !== undefined &&
      (reads.proxyProtocol !== true ||
        reads.appendsForwardedFor !== undefined ||
        reads.appendsForwarded !== undefined))
  ) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `reads of ${String(name)} is one of { forwardedFor: n }, { forwarded: n }, { header: name } or { proxyProtocol: true }`,
    );
  }
  const { header, forwardedFor, forwarded, proxyProtocol } = reads;
  return defineProxy({
    name: name as N,
    trust,
    treatAsStrong,
    healthCheck,
    edge,
    required,
    repeats,
    reads: {
      headers: header === undefined ? [] : [header],
      forwardedFor,
      forwarded,
      proxyProtocol,
      appendsForwardedFor: reads.appendsForwardedFor,
      appendsForwarded: reads.appendsForwarded,
      protocol: reads.protocol,
      host: reads.host,
    },
    read: (at) =>
      proxyProtocol
        ? at.proxySource()
        : forwardedFor !== undefined
          ? at.forwardedFor(forwardedFor, { allowPort })
          : forwarded !== undefined
            ? at.forwarded(forwarded)
            : at.header(header, { allowPort }),
  });
}
