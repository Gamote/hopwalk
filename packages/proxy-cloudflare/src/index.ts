import {
  AnomalyClass,
  type CheckTrust,
  ConfigErrorCode,
  ConnectionKind,
  type CredentialsOfTrust,
  defineProxy,
  HopwalkConfigError,
  type HopwalkProxy,
  type NonEmptyReason,
  type RequestOfTrust,
  type RequiredOption,
  type ScopedCredentials,
  specialRanges,
  type Trust,
} from "hopwalk";

/** Cloudflare's Pseudo IPv4 zone setting. */
export const PseudoIpv4 = {
  OFF: "OFF",
  ADD_HEADER: "ADD_HEADER",
  OVERWRITE_HEADERS: "OVERWRITE_HEADERS",
} as const;
export type PseudoIpv4 = (typeof PseudoIpv4)[keyof typeof PseudoIpv4];

/**
 * `who.at("cloudflare").view`, present only when the proxy's read gave a report. Each field only when
 * the declared zone settings produce it and it passed its checks. `reported` is the proxy's report;
 * every other address is only parsed, so it never passes where a believed address is required.
 */
export interface CloudflareView {
  /** The proxy's report. */
  readonly reported: string;
  /** CF-Connecting-IP; absent when it is the Class E pseudo IPv4 ("Overwrite Headers"). */
  readonly connectingIp?: string;
  /** CF-Connecting-IPv6, read under "Overwrite Headers" for an IPv6 visitor. */
  readonly connectingIpv6?: string;
  /** The Class E pseudo IPv4 Cloudflare sends: CF-Pseudo-IPv4 ("Add Header"), or CF-Connecting-IP ("Overwrite Headers"). */
  readonly pseudoIpv4?: string;
  /** True-Client-IP, when the zone adds it. */
  readonly trueClientIp?: string;
  /** The X-Forwarded-For entry Cloudflare appended, unless it is Class E. */
  readonly appendedForwardedFor?: string;
  /** CF-Worker: the zone of the Worker that made the request, a validated host name in lower case. */
  readonly worker?: string;
}

/** The anomaly codes the Cloudflare proxy registers beside the core's. */
export const CloudflareAnomalyCode = {
  /**
   * The headers Cloudflare writes the visitor's address in do not all hold the same one. `clientWith`
   * still gives the client.
   */
  CLOUDFLARE_HEADERS_DISAGREE: "CLOUDFLARE_HEADERS_DISAGREE",
  /** `CF-Worker` names a zone that is not in `workerZones`. `clientWith` gives nothing. */
  FOREIGN_WORKER: "FOREIGN_WORKER",
  /** A visitor header that the declared `zone` settings do not produce. `clientWith` still gives the client. */
  UNEXPECTED_CLOUDFLARE_HEADER: "UNEXPECTED_CLOUDFLARE_HEADER",
  /** Another zone's Worker made the request, so the address is infrastructure. `clientWith` gives nothing. */
  CLOUDFLARE_WORKER: "CLOUDFLARE_WORKER",
} as const;
export type CloudflareAnomalyCode =
  (typeof CloudflareAnomalyCode)[keyof typeof CloudflareAnomalyCode];

export interface CloudflareCodes {
  readonly [CloudflareAnomalyCode.CLOUDFLARE_HEADERS_DISAGREE]: typeof AnomalyClass.INTEGRITY;
  readonly [CloudflareAnomalyCode.FOREIGN_WORKER]: typeof AnomalyClass.INTEGRITY;
  readonly [CloudflareAnomalyCode.UNEXPECTED_CLOUDFLARE_HEADER]: typeof AnomalyClass.SUSPICIOUS;
  readonly [CloudflareAnomalyCode.CLOUDFLARE_WORKER]: typeof AnomalyClass.INFO;
}

/** The headers "Remove visitor IP headers" removes, read as addresses. */
const VISITOR_IP_HEADERS = [
  "cf-connecting-ip",
  "cf-connecting-ipv6",
  "cf-pseudo-ipv4",
  "true-client-ip",
] as const;

/** The address a Worker's request to another zone comes from, in canonical form. */
const WORKER_ADDRESS = "2a06:98c0:3600::103";

export interface CloudflareExtra<C, N extends string> {
  readonly codes: CloudflareCodes;
  readonly reasons: never;
  readonly credentials: ScopedCredentials<N, CredentialsOfTrust<C>>;
}

/** The zone settings that decide what Cloudflare sends. Leave them out for Cloudflare's defaults. */
export interface CloudflareZone {
  /** Pseudo IPv4. Default `OFF`. */
  readonly pseudoIpv4?: PseudoIpv4 | undefined;
  /** The managed transform that adds True-Client-IP. Default false. */
  readonly trueClientIp?: boolean | undefined;
  /** The managed transform "Remove visitor IP headers". Default false. */
  readonly removeVisitorIpHeaders?: boolean | undefined;
}

const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

/** A host name of letters, digits and hyphens, labels of 1 to 63 characters, at most 253 in all, no trailing dot. */
function isHostName(text: string): boolean {
  return text.length <= 253 && text.split(".").every((label) => HOST_LABEL.test(label));
}

function checkedZone(zone: unknown): Required<CloudflareZone> {
  if (zone !== undefined && (typeof zone !== "object" || zone === null)) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      "zone of cloudflare must be an object",
    );
  }
  const {
    pseudoIpv4 = PseudoIpv4.OFF,
    trueClientIp = false,
    removeVisitorIpHeaders = false,
  } = (zone ?? {}) as CloudflareZone;
  if (!(Object.values(PseudoIpv4) as unknown[]).includes(pseudoIpv4)) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `zone.pseudoIpv4 is one of ${Object.values(PseudoIpv4).join(", ")}`,
    );
  }
  if (typeof trueClientIp !== "boolean" || typeof removeVisitorIpHeaders !== "boolean") {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      "zone.trueClientIp and zone.removeVisitorIpHeaders are booleans",
    );
  }
  if (removeVisitorIpHeaders && trueClientIp) {
    throw new HopwalkConfigError(
      ConfigErrorCode.CONTRADICTORY_READS,
      "Cloudflare does not add True-Client-IP while it removes visitor IP headers; declare one of them",
    );
  }
  if (removeVisitorIpHeaders && pseudoIpv4 === PseudoIpv4.OVERWRITE_HEADERS) {
    throw new HopwalkConfigError(
      ConfigErrorCode.CONTRADICTORY_READS,
      "under Overwrite Headers the appended entry is a pseudo IPv4 and the visitor's IPv6 header is removed, so no report can be read",
    );
  }
  return { pseudoIpv4, trueClientIp, removeVisitorIpHeaders };
}

/**
 * Cloudflare in front of the app, the outermost proxy. Trusted on `cloudflareRanges` from
 * `@hopwalk/ranges-cloudflare`, which every Cloudflare customer shares, so `WEAK`. The way to
 * `STRONG` is `[ipRanges(cloudflareRanges), credential("origin-pull", fn)]` with an origin-pull certificate
 * dedicated to the zone; the global origin-pull certificate is shared across Cloudflare accounts and
 * proves nothing. Reads the header the declared zone settings say carries the visitor, cross-checks it
 * with the entry Cloudflare appended to X-Forwarded-For, and tags another zone's Worker as
 * infrastructure. A `CF-Worker` that is not one of `workerZones` raises `FOREIGN_WORKER` and makes the
 * result not fully trusted.
 */
export function cloudflare<
  const C extends Trust,
  const N extends string = "cloudflare",
  const W extends string = never,
>(
  // Apart from the rest, so that a missing or misspelt option is named in the compile error.
  options: {
    /** Default `"cloudflare"`. */
    readonly name?: N | undefined;
  } & {
    /**
     * How Cloudflare is trusted: `cloudflareRanges`, or a list of `ipRanges(cloudflareRanges)` and a
     * `credential`.
     */
    readonly trust: C & CheckTrust<C>;
    /** Default: Cloudflare's defaults. */
    readonly zone?: CloudflareZone | undefined;
    /** Zones whose Workers may call this app. Default none. */
    readonly workerZones?: readonly string[] | undefined;
    /**
     * Whether every request must come through this proxy, default true: a request that skips
     * it is then not fully trusted. With `false`, a mistyped range in `trust` can return the proxy's
     * own address as the visitor's, fully trusted: see {@link RequiredOption}.
     */
    readonly required?: RequiredOption | undefined;
    /**
     * The app's declaration that this proxy is `STRONG`, with the reason `describeSettings()` prints. For
     * proof hopwalk cannot see, such as a client certificate that only this proxy has, checked before the
     * request reaches the app. When nothing else can use the proxy's private ranges, declare it on them
     * instead: `ipRanges(ranges, { exclusive: "reason" })`.
     */
    readonly treatAsStrong?: NonEmptyReason<W> | undefined;
  },
): HopwalkProxy<NoInfer<N>, CloudflareView, CloudflareExtra<C, NoInfer<N>>, RequestOfTrust<C>> {
  const { trust, zone, workerZones = [], required, treatAsStrong, name = "cloudflare" } = options;
  const settings = checkedZone(zone);
  if (
    !Array.isArray(workerZones) ||
    !workerZones.every((zoneName) => typeof zoneName === "string" && isHostName(zoneName))
  ) {
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_NAME,
      "workerZones holds host names, such as example.com",
    );
  }
  const ownZones = new Set(workerZones.map((zoneName) => zoneName.toLowerCase()));
  const isClassE = (ip: string | undefined): ip is string =>
    ip !== undefined && specialRanges.classE.has(ip);
  const overwrite = settings.pseudoIpv4 === PseudoIpv4.OVERWRITE_HEADERS;

  return defineProxy({
    name: name as N,
    reads: {
      headers: VISITOR_IP_HEADERS,
      values: ["cf-worker", "cf-visitor", "x-forwarded-proto"],
      forwardedFor: 1,
      protocol: "x-forwarded-proto",
    },
    anomalies: {
      [CloudflareAnomalyCode.CLOUDFLARE_HEADERS_DISAGREE]: AnomalyClass.INTEGRITY,
      [CloudflareAnomalyCode.FOREIGN_WORKER]: AnomalyClass.INTEGRITY,
      [CloudflareAnomalyCode.UNEXPECTED_CLOUDFLARE_HEADER]: AnomalyClass.SUSPICIOUS,
      [CloudflareAnomalyCode.CLOUDFLARE_WORKER]: AnomalyClass.INFO,
    },
    edge: true,
    // Cloudflare writes both. A proxy or a platform between it and the app overwrites X-Forwarded-Proto.
    protocol: (at) =>
      at.isFirst && at.connection.kind !== ConnectionKind.PLATFORM
        ? at.value("x-forwarded-proto")
        : /^\{\s*"scheme"\s*:\s*"(https?)"\s*\}$/i.exec(at.value("cf-visitor") ?? "")?.[1],
    required,
    trust,
    treatAsStrong,
    read: (at) => {
      const present = (header: (typeof VISITOR_IP_HEADERS)[number]) =>
        at.value(header) !== undefined;
      const unexpected = () => at.anomaly(CloudflareAnomalyCode.UNEXPECTED_CLOUDFLARE_HEADER);

      const worker = at.value("cf-worker");
      if (worker !== undefined && !(isHostName(worker) && ownZones.has(worker.toLowerCase())))
        at.notFullyTrusted(CloudflareAnomalyCode.FOREIGN_WORKER);

      if (settings.removeVisitorIpHeaders) {
        if (VISITOR_IP_HEADERS.some(present)) unexpected();
        const appended = at.forwardedFor(1);
        if (appended.address === WORKER_ADDRESS) {
          at.anomaly(CloudflareAnomalyCode.CLOUDFLARE_WORKER);
          return at.infrastructure(appended);
        }
        return appended;
      }

      const connecting = at.parsed("cf-connecting-ip");
      const pseudo = at.parsed("cf-pseudo-ipv4");
      let report = at.header("cf-connecting-ip");
      if (overwrite && isClassE(connecting)) {
        report = at.header("cf-connecting-ipv6");
        if (report.address !== undefined && !report.address.includes(":"))
          return at.stop("REPORT_INVALID");
      } else if (present("cf-connecting-ipv6")) {
        unexpected();
      }
      if (
        settings.pseudoIpv4 === PseudoIpv4.OFF
          ? present("cf-pseudo-ipv4")
          : present("cf-pseudo-ipv4") && !isClassE(pseudo)
      ) {
        unexpected();
      }
      if (settings.trueClientIp) {
        const trueClient = at.parsed("true-client-ip");
        if (connecting !== undefined && trueClient !== connecting)
          at.anomaly(CloudflareAnomalyCode.CLOUDFLARE_HEADERS_DISAGREE);
      } else if (present("true-client-ip")) {
        unexpected();
      }
      if (report.address === WORKER_ADDRESS) {
        at.anomaly(CloudflareAnomalyCode.CLOUDFLARE_WORKER);
        return at.infrastructure(report);
      }
      const appended = at.parsedForwardedFor(1);
      if (connecting !== undefined && appended !== connecting)
        at.anomaly(CloudflareAnomalyCode.CLOUDFLARE_HEADERS_DISAGREE);
      return report;
    },
    view: (at) => {
      const connecting = settings.removeVisitorIpHeaders
        ? undefined
        : at.parsed("cf-connecting-ip");
      const pseudo =
        settings.pseudoIpv4 === PseudoIpv4.ADD_HEADER ? at.parsed("cf-pseudo-ipv4") : undefined;
      const connectingIpv6 =
        overwrite && isClassE(connecting) ? at.parsed("cf-connecting-ipv6") : undefined;
      const trueClientIp = settings.trueClientIp ? at.parsed("true-client-ip") : undefined;
      const appended = at.passedForwardedFor()[0];
      const worker = at.value("cf-worker");
      const view: { -readonly [K in keyof CloudflareView]: CloudflareView[K] } = {
        reported: at.report,
      };
      if (connecting !== undefined && !isClassE(connecting)) view.connectingIp = connecting;
      if (connectingIpv6 !== undefined) view.connectingIpv6 = connectingIpv6;
      if (overwrite && isClassE(connecting)) view.pseudoIpv4 = connecting;
      if (isClassE(pseudo)) view.pseudoIpv4 = pseudo;
      if (trueClientIp !== undefined) view.trueClientIp = trueClientIp;
      if (appended !== undefined && !isClassE(appended)) view.appendedForwardedFor = appended;
      if (worker !== undefined && isHostName(worker)) view.worker = worker.toLowerCase();
      return view as CloudflareView;
    },
  });
}
