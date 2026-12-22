/**
 * An anomaly's class. Alert on the rates of `INTEGRITY` anomalies; `SUSPICIOUS` and `INFO` are capped
 * at 16 per request together, info dropped first.
 */
export const AnomalyClass = {
  INTEGRITY: "INTEGRITY",
  SUSPICIOUS: "SUSPICIOUS",
  INFO: "INFO",
} as const;
export type AnomalyClass = (typeof AnomalyClass)[keyof typeof AnomalyClass];

/** The core anomaly codes. A proxy registers codes of its own beside these, never one of these. */
export const AnomalyCode = {
  /**
   * The request did not come through a required proxy, or the proxy's `trust` is set wrong. `client` is
   * whoever connected in its place, and `clientWith` gives nothing.
   */
  REQUIRED_PROXY_NOT_TRUSTED: "REQUIRED_PROXY_NOT_TRUSTED",
  /** A trusted proxy did not send the header it reports the client in. There is no client. */
  REPORT_MISSING: "REPORT_MISSING",
  /** What a trusted proxy reported is not one address it may report. There is no client. */
  REPORT_INVALID: "REPORT_INVALID",
  /** More than one member of a `oneOf` is trusted, so hopwalk cannot tell which to read. There is no client. */
  AMBIGUOUS_PROXY: "AMBIGUOUS_PROXY",
  /**
   * The app's own code for a proxy threw, returned a promise or broke a rule of its context. A failed
   * check counts as not trusted, a failed `required` as required, a failed read as `REPORT_INVALID`, and
   * a failed view is left out.
   */
  TRUST_CHECK_ERROR: "TRUST_CHECK_ERROR",
  /**
   * The connection carries a PROXY protocol source that the settings don't read from whoever connected.
   * There is no client.
   */
  PROXY_HEADER_UNREAD: "PROXY_HEADER_UNREAD",
  /**
   * A header of a proxy that isn't required came, but the request isn't from that proxy. Either its
   * `trust` lacks an address, or someone wrote the header. `clientWith` still gives the client, whoever
   * sent the request.
   */
  HEADER_WITHOUT_ITS_PROXY: "HEADER_WITHOUT_ITS_PROXY",
  /** The input could not be read, such as the wrong object given to `resolve`. There is no client. */
  INTERNAL_ERROR: "INTERNAL_ERROR",
  /**
   * A header that holds one address came with several. `clientWith` still gives the client, unless
   * `REPORT_INVALID` came too.
   */
  DUPLICATE_HEADER: "DUPLICATE_HEADER",
  /** The first proxy made the request itself: its health check. `clientWith` gives nothing. */
  STARTED_AT_PROXY: "STARTED_AT_PROXY",
} as const;
export type AnomalyCode = (typeof AnomalyCode)[keyof typeof AnomalyCode];

/** The class of each core code, so that an anomaly's class narrows by its code. */
export const CoreAnomalyClasses = {
  [AnomalyCode.REQUIRED_PROXY_NOT_TRUSTED]: AnomalyClass.INTEGRITY,
  [AnomalyCode.REPORT_MISSING]: AnomalyClass.INTEGRITY,
  [AnomalyCode.REPORT_INVALID]: AnomalyClass.INTEGRITY,
  [AnomalyCode.AMBIGUOUS_PROXY]: AnomalyClass.INTEGRITY,
  [AnomalyCode.TRUST_CHECK_ERROR]: AnomalyClass.INTEGRITY,
  [AnomalyCode.PROXY_HEADER_UNREAD]: AnomalyClass.INTEGRITY,
  [AnomalyCode.HEADER_WITHOUT_ITS_PROXY]: AnomalyClass.INTEGRITY,
  [AnomalyCode.INTERNAL_ERROR]: AnomalyClass.INTEGRITY,
  [AnomalyCode.DUPLICATE_HEADER]: AnomalyClass.SUSPICIOUS,
  [AnomalyCode.STARTED_AT_PROXY]: AnomalyClass.INFO,
} as const satisfies Record<AnomalyCode, AnomalyClass>;
export type CoreAnomalies = typeof CoreAnomalyClasses;

/** What an anomaly concerns: a proxy (or the connection), or a header. */
export type Concern<H extends string> =
  { readonly proxy: H | "connection" } | { readonly header: string };
export type Anomaly<Codes extends object, H extends string> = {
  [K in keyof Codes & string]: {
    readonly code: K;
    readonly class: Codes[K];
    readonly concern: Concern<H>;
  };
}[keyof Codes & string];

/** What an anomaly concerns, as the core holds it. */
export type ConcernData = { readonly proxy: string } | { readonly header: string };

export interface AnomalyData {
  readonly code: string;
  readonly class: AnomalyClass;
  readonly concern: ConcernData;
}

/** Suspicious and info anomalies kept per request, together; integrity anomalies are never capped. */
export const ANOMALY_CAP = 16;

function anomalyKey(code: string, concern: ConcernData): string {
  if ("proxy" in concern) return `${code}\u0000proxy\u0000${concern.proxy}`;
  return `${code}\u0000header\u0000${concern.header}`;
}

/** The anomalies of one request: deduplicated by code and concern, capped when the request ends. */
export class AnomalySink {
  private readonly list: AnomalyData[] = [];
  private readonly seen = new Set<string>();

  add(code: string, anomalyClass: AnomalyClass, concern: ConcernData): void {
    const key = anomalyKey(code, concern);
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.list.push({ code, class: anomalyClass, concern });
  }

  /** Every anomaly raised, before the cap. */
  all(): readonly AnomalyData[] {
    return this.list;
  }

  /** The anomalies after the cap, in the order raised, and how many were dropped (info first). */
  capped(): { readonly anomalies: readonly AnomalyData[]; readonly dropped: number } {
    const capped = this.list.filter((anomaly) => anomaly.class !== AnomalyClass.INTEGRITY);
    let excess = capped.length - ANOMALY_CAP;
    const dropped = new Set<AnomalyData>();
    for (const anomalyClass of [AnomalyClass.INFO, AnomalyClass.SUSPICIOUS]) {
      for (let i = this.list.length - 1; i >= 0 && excess > 0; i--) {
        const anomaly = this.list[i];
        if (anomaly?.class === anomalyClass) {
          dropped.add(anomaly);
          excess--;
        }
      }
    }
    return {
      anomalies: this.list.filter((anomaly) => !dropped.has(anomaly)),
      dropped: dropped.size,
    };
  }
}
