import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { headersOf, tcp } from "../test/walk-helpers.js";
import {
  AnomalyClass,
  type AnyProxy,
  type Connection,
  credential,
  defineProxy,
  Hopwalk,
  type HopwalkWarning,
  oneOf,
  proxy,
} from "./index.js";

const DOCS = "https://github.com/Gamote/hopwalk/blob/main/docs";
const MINUTE = 60_000;

const balancer = proxy({
  name: "load-balancer",
  trust: ["10.10.0.0/16"],
  reads: { forwardedFor: 1 },
});

interface Sent {
  readonly from: string;
  readonly headers?: Record<string, string>;
}
const visitor = (from = "10.10.3.21"): Sent => ({
  from,
  headers: { "x-forwarded-for": "203.0.113.7" },
});
const healthCheck: Sent = { from: "10.0.0.8" };
const stranger: Sent = { from: "198.51.100.4", headers: { "x-forwarded-for": "192.0.2.1" } };
const times = (count: number, sent: Sent) => Array.from({ length: count }, () => sent);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

/** The messages an app gets while it answers these requests, spread over each minute. */
function warningsOver(
  minutes: number,
  perMinute: (minute: number) => readonly Sent[],
  proxies: readonly AnyProxy[] = [balancer],
): readonly string[] {
  const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
  const hopwalk = new Hopwalk({ proxies, onWarning });
  for (let minute = 0; minute < minutes; minute++) {
    const requests = perMinute(minute);
    for (const { from, headers = {} } of requests) {
      hopwalk.resolve({ connection: tcp(from), headers: headersOf(headers) });
      vi.advanceTimersByTime(MINUTE / requests.length);
    }
  }
  return onWarning.mock.calls
    .filter(([{ code }]) => code === "MOST_REQUESTS_WITHOUT_ADDRESS")
    .map(([{ message }]) => message);
}

describe("MOST_REQUESTS_WITHOUT_ADDRESS", () => {
  it.each<[string, number, (minute: number) => readonly Sent[]]>([
    ["everything is right", 0, () => times(50, visitor())],
    ["the load balancer moved", 6, () => times(50, visitor("10.20.0.9"))],
    [
      "it moved in minute 30",
      3,
      (minute) => times(50, visitor(minute < 30 ? "10.10.3.21" : "10.20.0.9")),
    ],
    ["one visitor a minute, and the load balancer moved", 3, () => [visitor("10.20.0.9")]],
    ["only health checks", 0, () => times(6, healthCheck)],
    ["a stranger sends 30% around it", 0, () => [...times(35, visitor()), ...times(15, stranger)]],
    ["a stranger sends 90% around it", 6, () => [...times(5, visitor()), ...times(45, stranger)]],
  ])("comes at most every 10 minutes while most fail, in 65 minutes: %s", (_, count, perMinute) => {
    expect(warningsOver(65, perMinute)).toHaveLength(count);
  });

  it("counts the requests that name a visitor in Forwarded, when a proxy is read from it", () => {
    const sent: Sent = { from: "10.20.0.9", headers: { forwarded: "for=203.0.113.7" } };
    const reads = (name: "forwarded" | "forwardedFor") =>
      proxy({ name: "lb", trust: ["10.10.0.0/16"], reads: { [name]: 1 } } as never);
    expect(warningsOver(11, () => times(5, sent), [reads("forwarded")])).toHaveLength(1);
    expect(warningsOver(11, () => times(5, sent), [reads("forwardedFor")])).toEqual([]);
  });

  it("stops when the settings fit again, and speaks again when they don't", () => {
    const moved = (minute: number) => minute < 15 || minute >= 45;
    const perMinute = (minute: number) =>
      times(10, visitor(moved(minute) ? "10.20.0.9" : "10.10.3.21"));
    expect(warningsOver(30, perMinute)).toHaveLength(1);
    expect(warningsOver(61, perMinute)).toHaveLength(2);
  });

  const notTrusted = `See ${DOCS}/guides/troubleshooting.md#not_trusted`;
  const cdn = proxy({
    name: "cdn",
    trust: ["172.64.0.0/13"],
    reads: { header: "cf-connecting-ip" },
  });
  const cluster = proxy({
    name: "cluster",
    trust: ["10.0.0.0/16"],
    reads: { forwardedFor: 1 },
    repeats: true,
  });
  const bySecret = proxy({
    name: "gateway",
    trust: credential("token", (input) => input.headers.get("x-token") === "secret"),
    reads: { forwardedFor: 1 },
  });
  const two = defineProxy({
    name: "gateway",
    trust: ["10.10.0.0/16"],
    reads: { headers: ["x-gateway-client"] },
    reasons: ["NO_VISITOR"],
    read: (at) => at.stop("NO_VISITOR"),
  });

  it.each<[string, readonly AnyProxy[], readonly Sent[], string]>([
    [
      "one private address",
      [balancer],
      [visitor("10.20.0.9")],
      `most often with NOT_TRUSTED at "load-balancer". Some came from 10.20.0.9. If that is "load-balancer", add its network to its trust. If it is another proxy of yours, add that one to your settings. ${notTrusted}`,
    ],
    [
      "several, at most three",
      [balancer],
      ["10.20.0.9", "10.20.0.10", "10.20.0.11", "10.20.0.12"].map(visitor),
      `most often with NOT_TRUSTED at "load-balancer". Some came from 10.20.0.9, 10.20.0.10 and 10.20.0.11. If those are "load-balancer", add their network to its trust. If they are another proxy of yours, add that one to your settings. ${notTrusted}`,
    ],
    [
      "only a public one, which is never named",
      [balancer],
      [stranger],
      `most often with NOT_TRUSTED at "load-balancer". ${notTrusted}`,
    ],
    [
      "the known proxy before the one that doesn't fit, which needs no change",
      [balancer, cdn],
      [visitor()],
      `most often with NOT_TRUSTED at "cdn". ${notTrusted}`,
    ],
    [
      "a proxy known by a secret, to which no network belongs",
      [bySecret],
      [visitor("10.0.0.5")],
      `most often with NOT_TRUSTED at "gateway". ${notTrusted}`,
    ],
    [
      "a oneOf, which has no trust of its own",
      [oneOf({ name: "front", members: [balancer, cdn] })],
      [visitor("10.20.0.9")],
      `most often with NOT_TRUSTED at "front". ${notTrusted}`,
    ],
    [
      "the reason that came most often, of two",
      [balancer, cdn],
      [visitor("10.20.0.9"), visitor(), visitor(), visitor()],
      `most often with NOT_TRUSTED at "cdn". ${notTrusted}`,
    ],
    [
      "the known proxy, which sends no address",
      [cdn],
      [{ from: "172.68.4.9", headers: { "x-forwarded-for": "203.0.113.7" } }],
      `most often with REPORT_MISSING at "cdn". See ${DOCS}/guides/troubleshooting.md#report_missing`,
    ],
    [
      "one that repeats, which takes a node for one more proxy",
      [cluster],
      [{ from: "10.0.9.9", headers: { "x-forwarded-for": "10.0.1.5" } }],
      `most often with REPORT_MISSING at "cluster". "cluster" repeats, so every address in its trust counts as one more proxy. If a Kubernetes node or Docker's gateway takes the visitor's place there, a visitor can make up an address, so leave that one out of its trust. See ${DOCS}/guides/troubleshooting.md#report_missing`,
    ],
    [
      "the same proxy in a list, for most of them",
      [oneOf({ name: "way-in", members: [[cluster, cdn], balancer] })],
      [
        { from: "10.0.9.9", headers: { "x-forwarded-for": "10.0.1.5" } },
        { from: "10.0.9.9", headers: { "x-forwarded-for": "10.0.1.6" } },
        { from: "10.0.9.9", headers: { "cf-connecting-ip": "203.0.113.7" } },
        visitor("10.0.9.9"),
      ],
      `most often with REPORT_MISSING at "cluster". "cluster" repeats, so every address in its trust counts as one more proxy. If a Kubernetes node or Docker's gateway takes the visitor's place there, a visitor can make up an address, so leave that one out of its trust. See ${DOCS}/guides/troubleshooting.md#report_missing`,
    ],
    [
      "the same proxy, when it doesn't write X-Forwarded-For at all",
      [cluster, cdn],
      [
        { from: "10.0.9.9", headers: { "cf-connecting-ip": "203.0.113.7" } },
        { from: "10.0.9.9", headers: { "cf-connecting-ip": "203.0.113.7" } },
        { from: "10.0.9.9", headers: { "x-forwarded-for": "10.0.1.5" } },
        { from: "10.0.9.9", headers: { "cf-connecting-ip": "203.0.113.8" } },
      ],
      `most often with REPORT_MISSING at "cluster". See ${DOCS}/guides/troubleshooting.md#report_missing`,
    ],
    [
      "the same proxy, when nothing reached it",
      [cluster],
      [stranger],
      `most often with NOT_TRUSTED at "cluster". ${notTrusted}`,
    ],
    [
      "a reason of the app's own proxy",
      [two],
      [{ from: "10.10.3.21", headers: { "x-gateway-client": "203.0.113.7" } }],
      `most often with NO_VISITOR at "gateway". See ${DOCS}/reference/codes.md#most_requests_without_address`,
    ],
  ])("says where they stopped, and what to do: %s", (_, proxies, senders, end) => {
    const perMinute = () => senders.flatMap((sent) => times(4 / senders.length, sent));
    expect(warningsOver(11, perMinute, proxies)).toEqual([
      `hopwalk: 40 of the last 40 requests ended without an address, ${end}`,
    ]);
  });

  it("doesn't count what the app's own read objects to, whatever optional proxy wasn't used after it", () => {
    const strict = defineProxy({
      name: "strict",
      trust: ["10.10.0.0/16"],
      reads: { forwardedFor: 1 },
      anomalies: { ODD: AnomalyClass.INTEGRITY },
      read: (at) => {
        at.notFullyTrusted("ODD");
        return at.forwardedFor(1);
      },
    });
    const optional = proxy({
      name: "optional",
      trust: ["172.64.0.0/13"],
      reads: { header: "cf-connecting-ip" },
      required: false,
    });
    expect(warningsOver(21, () => times(4, visitor()), [strict, optional])).toEqual([]);
  });

  it("doesn't count the proxy's own health check, or a machine that the read recognised", () => {
    const monitored = defineProxy({
      name: "lb",
      trust: ["10.10.0.0/16"],
      reads: { headers: ["x-lb-client"] },
      healthCheck: { userAgent: "Health-Check/1" },
      read: (at) => at.infrastructure(at.header("x-lb-client")),
    });
    const optional = proxy({
      name: "optional",
      trust: ["172.64.0.0/13"],
      reads: { header: "cf-connecting-ip" },
      required: false,
    });
    const own: Sent = {
      from: "10.10.3.21",
      headers: { "user-agent": "Health-Check/1", "x-forwarded-for": "10.10.3.21" },
    };
    const machine: Sent = { from: "10.10.3.21", headers: { "x-lb-client": "203.0.113.7" } };
    for (const sent of [own, machine])
      expect(warningsOver(21, () => times(4, sent), [monitored, optional])).toEqual([]);
  });

  it("leaves a result as it is when the headers can't be read", () => {
    const connection: Connection = tcp("10.10.3.21");
    const headers = {
      get: (name: string) => {
        if (name === "x-forwarded-for") throw new Error("broken");
        return name === "x-token" ? "secret" : name === "x-client" ? "203.0.113.7" : null;
      },
    };
    const hopwalk = new Hopwalk({
      proxies: [
        proxy({
          name: "gateway",
          trust: credential("token", (input) => input.headers.get("x-token") === "secret"),
          reads: { header: "x-client" },
        }),
      ],
      onWarning: () => undefined,
    });
    expect(hopwalk.resolve({ connection, headers }).client?.ip).toBe("203.0.113.7");
  });
});
