import type { Position } from "./define-proxy.js";
import { stopReasonLink, withCodeLink } from "./docs-links.js";
import { FORWARDED, FORWARDED_FOR } from "./headers.js";
import { CONNECTION } from "./input.js";
import { formatAddress, type IpBytes, sameAddress } from "./ip-parse.js";
import { ipCategory, PRIVATE_CATEGORIES } from "./ip-special.js";
import type { RequestState } from "./request-state.js";
import { proxyDefs } from "./settings.js";
import { StopReason } from "./stop-reason.js";
import type { WalkSummary } from "./walk.js";
import { WarningCode, type Warnings } from "./warnings.js";

const PERIOD_MS = 10 * 60 * 1000;
const FEWEST_REQUESTS = 20;
const MOST_ADDRESSES = 3;

/** The requests that ended at one proxy for one reason. */
interface Stop {
  readonly proxy: string;
  readonly reason: string;
  count: number;
  /**
   * The first private addresses that connected and that the proxy's ranges don't have; none for a proxy
   * that is known by something else. A visitor from the internet connects from none of them.
   */
  readonly senders: IpBytes[];
  /** Those of them in which the proxy took at least one address for one more of itself. */
  repeated: number;
}

/** The requests of one period. */
class Period {
  total = 0;
  failed = 0;
  /** By proxy and reason, so it has as many entries as the settings have such pairs, whoever sends what. */
  readonly stops = new Map<string, Stop>();
  readonly start: number;

  constructor(start: number) {
    this.start = start;
  }
}

/**
 * Counts the requests that name a visitor in a header and those of them that ended without one, and warns
 * when most did. A period ends with the first request after ten minutes, so that no timer keeps the app's
 * process running.
 */
export class MostRequests {
  private period: Period | undefined;
  private readonly warnings: Warnings;
  private readonly addressHeaders: readonly string[];
  private readonly hasProxies: boolean;
  /** The proxies whose `trust` is a list of ranges and nothing else, so that a range can be missing there. */
  private readonly knownByRanges: ReadonlySet<string>;

  constructor(positions: readonly Position[], warnings: Warnings) {
    const headers = proxyDefs(positions).flatMap(({ reads }) =>
      reads.forwarded > 0 ? [FORWARDED, ...reads.headers] : reads.headers,
    );
    this.addressHeaders = [FORWARDED_FOR, ...headers];
    this.hasProxies = positions.length > 0;
    this.knownByRanges = new Set(
      positions
        .filter((position) => position.kind === "proxy" && position.trust?.kind === "ranges")
        .map(({ name }) => name),
    );
    this.warnings = warnings;
  }

  count(state: RequestState, walked: WalkSummary): void {
    // Without proxies no header is read at all.
    if (!this.hasProxies) return;
    const now = Date.now();
    this.period ??= new Period(now);
    // The clock can also be set back.
    if (Math.abs(now - this.period.start) >= PERIOD_MS && this.period.total >= FEWEST_REQUESTS) {
      const { total, failed } = this.period;
      if (failed * 2 > total) this.warn(this.period);
      this.period = new Period(now);
    }
    // A health check has no such header, and it often doesn't come through the proxies.
    if (!state.headers.anyCame(this.addressHeaders)) return;
    this.period.total += 1;
    if (!endedWithoutVisitor(walked)) return;
    this.period.failed += 1;
    this.remember(this.period, state, walked);
  }

  private remember({ stops }: Period, state: RequestState, walked: WalkSummary): void {
    const { caller, stoppedAt, records } = walked;
    if (stoppedAt === undefined) return;
    const { proxy, reason } = stoppedAt;
    const key = `${reason} ${proxy}`;
    const stop = stops.get(key) ?? { proxy, reason, count: 0, senders: [], repeated: 0 };
    stops.set(key, stop);
    stop.count += 1;
    if ((records.get(proxy)?.times ?? 1) > 1) stop.repeated += 1;

    const { senders } = stop;
    if (reason !== StopReason.NOT_TRUSTED || caller?.via !== CONNECTION) return;
    if (!this.knownByRanges.has(proxy)) return;
    const ip = "ip" in state.start ? state.start.ip : undefined;
    if (ip === undefined || senders.length === MOST_ADDRESSES) return;
    if (!PRIVATE_CATEGORIES.includes(ipCategory(ip))) return;
    if (!senders.some((sender) => sameAddress(sender, ip))) senders.push(ip);
  }

  private warn({ total, failed, stops }: Period): void {
    const [most] = [...stops.values()].sort((a, b) => b.count - a.count);
    if (most === undefined) return;
    const { proxy, reason, count, senders, repeated } = most;
    const code = WarningCode.MOST_REQUESTS_WITHOUT_ADDRESS;
    const cause =
      reason === StopReason.REPORT_MISSING && repeated * 2 > count
        ? `. "${proxy}" repeats, so every address in its trust counts as one more proxy. If a Kubernetes node or Docker's gateway takes the visitor's place there, a visitor can make up an address, so leave that one out of its trust`
        : whose(senders, proxy);
    const text = `hopwalk: ${failed} of the last ${total} requests ended without an address, most often with ${reason} at "${proxy}"${cause}`;
    const link = stopReasonLink(reason);
    const message = link === undefined ? withCodeLink(text, code) : `${text}. See ${link}`;
    this.warnings.send({ code, message });
  }
}

/** Whether the request came from a visitor and stopped before hopwalk had their address. */
function endedWithoutVisitor({ caller, stoppedAt, isComplete }: WalkSummary): boolean {
  if (isComplete || caller?.infrastructure === true) return false;
  return stoppedAt?.reason !== StopReason.STARTED_AT_PROXY;
}

/** What to do about the private addresses that connected; nothing when there are none. */
function whose(senders: readonly IpBytes[], proxy: string): string {
  const addresses = senders.map(formatAddress);
  const last = addresses.pop();
  if (last === undefined) return "";
  return addresses.length === 0
    ? `. Some came from ${last}. If that is "${proxy}", add its network to its trust. If it is another proxy of yours, add that one to your settings`
    : `. Some came from ${addresses.join(", ")} and ${last}. If those are "${proxy}", add their network to its trust. If they are another proxy of yours, add that one to your settings`;
}
