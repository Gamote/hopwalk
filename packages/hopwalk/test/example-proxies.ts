import {
  AnomalyClass,
  type CheckTrust,
  defineProxy,
  type HopwalkProxy,
  type NonEmptyReason,
  type ProxyExtra,
  type RequestOfTrust,
  type RequiredOption,
  type Trust,
  WhenNotFirst,
} from "../src/index.js";

// Two vendors' proxies that do not exist, so that the core's tests need no vendor's package.

interface ExampleOptions<C, N extends string, W extends string> {
  readonly name?: N;
  readonly trust: C & CheckTrust<C>;
  readonly required?: RequiredOption;
  readonly treatAsStrong?: NonEmptyReason<W>;
}

/** A load balancer that adds one address to X-Forwarded-For and has a health check of its own. */
export function loadBalancer<
  const C extends Trust,
  const N extends string = "load-balancer",
  const W extends string = never,
>({
  trust,
  required,
  treatAsStrong,
  name = "load-balancer" as N,
}: ExampleOptions<C, N, W>): HopwalkProxy<
  NoInfer<N>,
  undefined,
  ProxyExtra<C, NoInfer<N>>,
  RequestOfTrust<C>
> {
  return defineProxy({
    name,
    reads: { forwardedFor: 1 },
    trust,
    treatAsStrong,
    healthCheck: { userAgent: "Health-Check/1", whenNotFirst: WhenNotFirst.IGNORE },
    required,
    read: (at) => at.forwardedFor(1),
  });
}

export const acmeRanges = ["172.64.0.0/13", "2a06:98c0::/29"] as const;

/** The address Acme's scripts call another customer's app from. */
const SCRIPT_ADDRESS = "2a06:98c0:3600::103";

export interface AcmeView {
  readonly reported: string;
  readonly clientIp?: string;
  readonly clientIpv4?: string;
  readonly appendedForwardedFor?: string;
}

export interface AcmeExtra<C, N extends string> {
  readonly codes: {
    readonly ACME_HEADERS_DISAGREE: typeof AnomalyClass.INTEGRITY;
    readonly FOREIGN_SCRIPT: typeof AnomalyClass.INTEGRITY;
    readonly UNEXPECTED_ACME_HEADER: typeof AnomalyClass.SUSPICIOUS;
    readonly ACME_SCRIPT: typeof AnomalyClass.INFO;
  };
  readonly reasons: never;
  readonly credentials: ProxyExtra<C, N>["credentials"];
}

/** A CDN that writes the visitor to `Acme-Client-IP`, adds it to X-Forwarded-For, and lets customers run scripts. */
export function acme<
  const C extends Trust,
  const N extends string = "acme",
  const W extends string = never,
>({
  trust,
  required,
  treatAsStrong,
  name = "acme" as N,
}: ExampleOptions<C, N, W>): HopwalkProxy<
  NoInfer<N>,
  AcmeView,
  AcmeExtra<C, NoInfer<N>>,
  RequestOfTrust<C>
> {
  return defineProxy({
    name,
    reads: {
      headers: ["acme-client-ip", "acme-client-ipv4"],
      values: ["acme-script"],
      forwardedFor: 1,
    },
    anomalies: {
      ACME_HEADERS_DISAGREE: AnomalyClass.INTEGRITY,
      FOREIGN_SCRIPT: AnomalyClass.INTEGRITY,
      UNEXPECTED_ACME_HEADER: AnomalyClass.SUSPICIOUS,
      ACME_SCRIPT: AnomalyClass.INFO,
    },
    edge: true,
    trust,
    required,
    treatAsStrong,
    read: (at) => {
      if (at.value("acme-script") !== undefined) at.notFullyTrusted("FOREIGN_SCRIPT");
      const clientIp = at.parsed("acme-client-ip");
      if (at.parsed("acme-client-ipv4") !== undefined) at.anomaly("UNEXPECTED_ACME_HEADER");
      const report = at.header("acme-client-ip");
      if (report.address === SCRIPT_ADDRESS) {
        at.anomaly("ACME_SCRIPT");
        return at.infrastructure(report);
      }
      const appended = at.parsedForwardedFor(1);
      if (clientIp !== undefined && appended !== clientIp) at.anomaly("ACME_HEADERS_DISAGREE");
      return report;
    },
    view: (at): AcmeView => {
      const clientIp = at.parsed("acme-client-ip");
      const clientIpv4 = at.parsed("acme-client-ipv4");
      const [appendedForwardedFor] = at.passedForwardedFor();
      return {
        reported: at.report,
        ...(clientIp === undefined ? {} : { clientIp }),
        ...(clientIpv4 === undefined ? {} : { clientIpv4 }),
        ...(appendedForwardedFor === undefined ? {} : { appendedForwardedFor }),
      };
    },
  });
}
