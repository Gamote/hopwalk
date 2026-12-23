import { describe, expect, it, vi } from "vitest";
import { acme, acmeRanges, loadBalancer } from "../test/example-proxies.js";
import { headersOf } from "../test/walk-helpers.js";
import {
  AnomalyClass,
  type AnyProxy,
  Assurance,
  type ClientAddress,
  type Connection,
  ConnectionKind,
  defineProxy,
  Hopwalk,
  type HopwalkInput,
  type HopwalkWarning,
  ipRanges,
  type NetworkSizes,
  oneOf,
  proxy,
  unreadableInput,
} from "./index.js";

const LB = ipRanges(["10.10.0.0/16"], {
  exclusive: "the task security group admits only the load balancer",
});
const hopwalk = new Hopwalk({
  proxies: [loadBalancer({ trust: LB }), acme({ trust: acmeRanges })],
});
const tcp = (address: string) => ({ kind: ConnectionKind.TCP, address }) as const;
const alb = () => loadBalancer({ trust: LB });
const viaAcme = (extra: Record<string, string> = {}) => ({
  connection: tcp("10.10.3.21"),
  headers: headersOf({
    "x-forwarded-for": "203.0.113.7, 172.68.4.9",
    "acme-client-ip": "203.0.113.7",
    ...extra,
  }),
});
const ours = (onWarning?: (warning: HopwalkWarning) => void) =>
  new Hopwalk({
    proxies: [alb(), acme({ trust: acmeRanges })],
    onWarning,
  });

describe("the result", () => {
  const who = hopwalk.resolve({
    connection: tcp("10.10.3.21"),
    headers: headersOf({
      "x-forwarded-for": "203.0.113.7, 172.68.4.9",
      "acme-client-ip": "203.0.113.7",
    }),
  });

  it("gives the last trusted report as the client, with where it came from", () => {
    expect(who.client).toEqual({
      ip: "203.0.113.7",
      version: 4,
      via: "acme",
      assurance: "WEAK",
      infrastructure: false,
    });
  });

  it("lists every proxy it reached, with its assurance and report", () => {
    expect(who.proxies).toEqual([
      { name: "load-balancer", status: "TRUSTED", assurance: "STRONG", reported: "172.68.4.9" },
      { name: "acme", status: "TRUSTED", assurance: "WEAK", reported: "203.0.113.7" },
    ]);
  });

  it("gives a proxy's record and view by name, NOT_REACHED for one the walk did not reach", () => {
    expect(who.at("acme")).toEqual({
      name: "acme",
      status: "TRUSTED",
      assurance: "WEAK",
      reported: "203.0.113.7",
      view: {
        reported: "203.0.113.7",
        clientIp: "203.0.113.7",
        appendedForwardedFor: "203.0.113.7",
      },
    });
    expect(who.at("load-balancer").view).toBeUndefined();
    const outsider = hopwalk.resolve({ connection: tcp("198.51.100.9"), headers: headersOf() });
    expect(outsider.at("acme")).toEqual({
      name: "acme",
      status: "NOT_REACHED",
      assurance: undefined,
      view: undefined,
    });
  });

  it("gives each anomaly with its class and what it concerns", () => {
    const repeated = hopwalk.resolve({
      connection: tcp("10.10.3.21"),
      headers: headersOf({
        "x-forwarded-for": "203.0.113.7, 172.68.4.9",
        "acme-client-ip": ["203.0.113.7", "198.51.100.9"],
      }),
    });
    expect(repeated.anomalies).toEqual([
      { code: "DUPLICATE_HEADER", class: "SUSPICIOUS", concern: { header: "acme-client-ip" } },
      { code: "REPORT_INVALID", class: "INTEGRITY", concern: { proxy: "acme" } },
    ]);
  });

  it("writes the same fields through logFields(), toJSON() and JSON.stringify", () => {
    const fields = {
      clientIp: "203.0.113.7",
      clientVia: "acme",
      clientAssurance: "WEAK",
      fullyTrusted: true,
      infrastructure: false,
      stoppedAt: undefined,
      anomalies: [],
      anomaliesDropped: 0,
    };
    expect(who.logFields()).toEqual(fields);
    expect(who.toJSON()).toEqual(fields);
    expect(JSON.parse(JSON.stringify(who))).toEqual(JSON.parse(JSON.stringify(fields)));
  });

  it("is frozen", () => {
    expect(Object.isFrozen(who)).toBe(true);
    expect(Object.isFrozen(who.client)).toBe(true);
    expect(Object.isFrozen(who.proxies)).toBe(true);
    expect(Object.isFrozen(who.proxies[0])).toBe(true);
    expect(Object.isFrozen(who.connection)).toBe(true);
  });

  it("shows the client's infrastructure flag in the log fields, false when there is no client", () => {
    const health = hopwalk.resolve({
      connection: tcp("10.10.3.21"),
      headers: headersOf({ "user-agent": "Health-Check/1" }),
    });
    expect(health.logFields()).toMatchObject({
      clientIp: "10.10.3.21",
      infrastructure: true,
      fullyTrusted: false,
      stoppedAt: { proxy: "load-balancer", reason: "STARTED_AT_PROXY" },
      anomalies: ["STARTED_AT_PROXY"],
    });
    const noClient = hopwalk.resolve({
      connection: tcp("10.10.3.21"),
      headers: headersOf({ "x-forwarded-for": "203.0.113.7, 172.68.4.9" }),
    });
    expect(noClient.logFields()).toMatchObject({ clientIp: undefined, infrastructure: false });
  });
});

describe("explain()", () => {
  it("gives parsed addresses, codes and lengths, never a raw header value", () => {
    const who = hopwalk.resolve({
      connection: tcp("10.10.3.21"),
      headers: headersOf({
        "x-forwarded-for": "203.0.113.7, 172.68.4.9",
        "acme-client-ip": ["203.0.113.7", "secret-looking-value"],
        authorization: "Bearer s",
      }),
    });
    const text = who.explain();
    expect(text).toContain("connection: TCP 10.10.3.21");
    expect(text).toContain("proxy load-balancer: TRUSTED, STRONG, reported 172.68.4.9");
    expect(text).toContain("proxy acme: REPORT_FAILED, WEAK, reason REPORT_INVALID");
    expect(text).toContain("anomaly: DUPLICATE_HEADER, SUSPICIOUS (header acme-client-ip)");
    expect(text).toContain("read acme-client-ip: duplicate, 33 characters");
    expect(text).not.toContain("secret-looking-value");
    expect(text).not.toContain("Bearer");
  });

  it.each([
    [
      "a fully trusted walk",
      () => hopwalk.resolve(viaAcme()),
      [
        "connection: TCP 10.10.3.21",
        "proxy load-balancer: TRUSTED, STRONG, reported 172.68.4.9",
        "proxy acme: TRUSTED, WEAK, reported 203.0.113.7",
        "client: 203.0.113.7 via acme, WEAK",
        "fully trusted: yes",
        "read x-forwarded-for: address, 11 characters, 172.68.4.9",
        "read acme-client-ip: address, 11 characters, 203.0.113.7",
        "read acme-client-ipv4: missing",
        "read x-forwarded-for: address, 11 characters, 203.0.113.7",
      ],
    ],
    [
      "a request that went around the proxy",
      () =>
        hopwalk.resolve({
          connection: tcp("198.51.100.4"),
          headers: headersOf({ "x-forwarded-for": "192.0.2.1" }),
        }),
      [
        "connection: TCP 198.51.100.4",
        "proxy load-balancer: NOT_TRUSTED",
        "client: 198.51.100.4 via connection, STRONG",
        "fully trusted: no",
        "stopped at: load-balancer, NOT_TRUSTED",
        "see https://github.com/Gamote/hopwalk/blob/main/docs/guides/troubleshooting.md#not_trusted",
        "anomaly: REQUIRED_PROXY_NOT_TRUSTED, INTEGRITY (proxy load-balancer)",
      ],
    ],
    [
      "a visitor who came around an optional proxy, without a link, since nothing is wrong",
      () =>
        new Hopwalk({ proxies: [acme({ trust: acmeRanges, required: false })] }).resolve({
          connection: tcp("198.51.100.4"),
          headers: headersOf(),
        }),
      [
        "connection: TCP 198.51.100.4",
        "proxy acme: NOT_TRUSTED",
        "client: 198.51.100.4 via connection, STRONG",
        "fully trusted: yes",
        "stopped at: acme, NOT_TRUSTED",
      ],
    ],
    [
      "a reason of the proxy's own, which has no link",
      () => {
        const picky = defineProxy({
          name: "picky",
          reads: { headers: ["x-picky"] },
          reasons: ["wrong-data-center"],
          trust: (at) => at.reject("wrong-data-center"),
          read: (at) => at.header("x-picky"),
        });
        return new Hopwalk({ proxies: [picky] }).resolve({
          connection: tcp("198.51.100.4"),
          headers: headersOf(),
        });
      },
      [
        "connection: TCP 198.51.100.4",
        "proxy picky: NOT_TRUSTED, reason wrong-data-center",
        "client: 198.51.100.4 via connection, STRONG",
        "fully trusted: no",
        "stopped at: picky, wrong-data-center",
        "anomaly: REQUIRED_PROXY_NOT_TRUSTED, INTEGRITY (proxy picky)",
      ],
    ],
    [
      "an objection, and an optional proxy after it that wasn't used and isn't the reason",
      () => {
        const strict = defineProxy({
          name: "strict",
          trust: LB,
          reads: { forwardedFor: 1 },
          anomalies: { ODD: AnomalyClass.INTEGRITY },
          read: (at) => {
            at.notFullyTrusted("ODD");
            return at.forwardedFor(1);
          },
        });
        const cdn = proxy({
          name: "cdn",
          trust: ["172.64.0.0/13"],
          reads: { header: "cf-connecting-ip" },
          required: false,
        });
        return new Hopwalk({ proxies: [strict, cdn] }).resolve({
          connection: tcp("10.10.3.21"),
          headers: headersOf({ "x-forwarded-for": "203.0.113.7" }),
        });
      },
      [
        "connection: TCP 10.10.3.21",
        "proxy strict: TRUSTED, STRONG, reported 203.0.113.7",
        "proxy cdn: NOT_TRUSTED",
        "client: 203.0.113.7 via strict, STRONG",
        "fully trusted: no",
        "stopped at: cdn, NOT_TRUSTED",
        "anomaly: ODD, INTEGRITY (proxy strict)",
        "read x-forwarded-for: address, 11 characters, 203.0.113.7",
      ],
    ],
    [
      "a health check, whose client is infrastructure",
      () =>
        hopwalk.resolve({
          connection: tcp("10.10.3.21"),
          headers: headersOf({ "user-agent": "Health-Check/1" }),
        }),
      [
        "connection: TCP 10.10.3.21",
        "proxy load-balancer: STARTED_AT_PROXY, STRONG",
        "client: 10.10.3.21 via connection, STRONG, infrastructure",
        "fully trusted: no",
        "stopped at: load-balancer, STARTED_AT_PROXY",
        "see https://github.com/Gamote/hopwalk/blob/main/docs/guides/troubleshooting.md#started_at_proxy",
        "anomaly: STARTED_AT_PROXY, INFO (proxy load-balancer)",
      ],
    ],
    [
      "an address that the app's own code found",
      () =>
        new Hopwalk({
          proxies: [
            defineProxy({
              name: "web-adapter",
              trust: ["127.0.0.0/8"],
              reads: { headers: ["x-context"] },
              read: (at) => at.report(at.value("x-context")?.slice(3)),
            }),
          ],
        }).resolve({
          connection: tcp("127.0.0.1"),
          headers: headersOf({ "x-context": "ip=203.0.113.7" }),
        }),
      [
        "connection: TCP 127.0.0.1",
        "proxy web-adapter: TRUSTED, WEAK, reported 203.0.113.7",
        "client: 203.0.113.7 via web-adapter, WEAK",
        "fully trusted: yes",
        "read by the code of web-adapter: address, 11 characters, 203.0.113.7",
      ],
    ],
    [
      "a proxy that repeats",
      () =>
        new Hopwalk({
          proxies: [
            proxy({
              name: "cluster",
              trust: ["10.0.0.0/16"],
              reads: { forwardedFor: 1 },
              repeats: true,
            }),
          ],
        }).resolve({
          connection: tcp("10.0.9.9"),
          headers: headersOf({ "x-forwarded-for": "203.0.113.7, 10.0.5.2, 10.0.5.1" }),
        }),
      [
        "connection: TCP 10.0.9.9",
        "proxy cluster: TRUSTED, WEAK, 3 in a row, reported 203.0.113.7",
        "client: 203.0.113.7 via cluster, WEAK",
        "fully trusted: yes",
        "read x-forwarded-for: address, 9 characters, 10.0.5.1",
        "read x-forwarded-for: address, 9 characters, 10.0.5.2",
        "read x-forwarded-for: address, 11 characters, 203.0.113.7",
      ],
    ],
    [
      "a proxy that repeats and never reports an address outside its ranges",
      () =>
        new Hopwalk({
          proxies: [
            proxy({
              name: "cluster",
              trust: ["10.0.0.0/16"],
              reads: { forwardedFor: 1 },
              repeats: true,
            }),
          ],
        }).resolve({
          connection: tcp("10.0.9.9"),
          headers: headersOf({ "x-forwarded-for": "10.0.5.2, 10.0.5.1" }),
        }),
      [
        "connection: TCP 10.0.9.9",
        "proxy cluster: REPORT_FAILED, WEAK, 3 in a row, reason REPORT_MISSING",
        "client: none",
        "fully trusted: no",
        "stopped at: cluster, REPORT_MISSING",
        "see https://github.com/Gamote/hopwalk/blob/main/docs/guides/troubleshooting.md#report_missing",
        "anomaly: REPORT_MISSING, INTEGRITY (proxy cluster)",
        "read x-forwarded-for: address, 9 characters, 10.0.5.1",
        "read x-forwarded-for: address, 8 characters, 10.0.5.2",
        "read x-forwarded-for: 2 of 3 addresses",
      ],
    ],
    [
      "a platform start",
      () =>
        new Hopwalk().resolve({
          connection: { kind: ConnectionKind.PLATFORM, name: "aws-lambda", address: "203.0.113.7" },
          headers: headersOf(),
        }),
      [
        "connection: PLATFORM aws-lambda 203.0.113.7",
        "client: 203.0.113.7 via connection, WEAK",
        "fully trusted: yes",
      ],
    ],
    [
      "a platform start declared strong",
      () =>
        new Hopwalk().resolve({
          connection: {
            kind: ConnectionKind.PLATFORM,
            name: "aws-lambda",
            address: "203.0.113.7",
            treatAsStrong: "only the function URL may invoke the function",
          },
          headers: headersOf(),
        }),
      [
        "connection: PLATFORM aws-lambda 203.0.113.7, treated as strong: only the function URL may invoke the function",
        "client: 203.0.113.7 via connection, STRONG",
        "fully trusted: yes",
      ],
    ],
  ])("gives one line per step for %s", (_, resolve, lines) => {
    expect(resolve().explain().split("\n")).toEqual(lines);
  });

  it("covers a trusted proxy without a valid report, where the view is undefined", () => {
    const who = hopwalk.resolve({
      connection: tcp("10.10.3.21"),
      headers: headersOf({ "x-forwarded-for": "203.0.113.7, 172.68.4.9" }),
    });
    expect(who.at("acme").view).toBeUndefined();
    expect(who.explain()).toContain("read acme-client-ip: missing");
    expect(
      who
        .explain()
        .split("\n")
        .filter((line) => line.startsWith("read ")),
    ).toEqual([
      "read x-forwarded-for: address, 11 characters, 172.68.4.9",
      "read acme-client-ip: missing",
      "read acme-client-ipv4: missing",
      "read x-forwarded-for: address, 11 characters, 203.0.113.7",
    ]);
  });

  it.each([
    ["no header", {}, "read x-forwarded-for: missing"],
    ["one address", { "x-forwarded-for": "203.0.113.7" }, "read x-forwarded-for: 1 of 3 addresses"],
    [
      "two addresses",
      { "x-forwarded-for": "203.0.113.7, 198.51.100.1" },
      "read x-forwarded-for: 2 of 3 addresses",
    ],
  ])(
    "says how many addresses X-Forwarded-For has of those the settings read: %s",
    (_, headers, line) => {
      const gateway = proxy({ name: "gateway", trust: LB, reads: { forwardedFor: 3 } });
      const who = new Hopwalk({ proxies: [gateway] }).resolve({
        connection: tcp("10.10.3.21"),
        headers: headersOf(headers),
      });
      expect(who.stoppedAt?.reason).toBe("REPORT_MISSING");
      expect(who.explain().split("\n").at(-1)).toBe(line);
    },
  );

  it.each([
    ["for=203.0.113.7", "invalid, 15 characters"],
    ["for=203.0.113.7, for=10.10.3.21", "duplicate, 31 characters"],
    ["203.0.113.7", undefined],
  ])("says that the parts of a Forwarded header can't be read: %s", (forwarded, read) => {
    const nginx = proxy({ name: "nginx", trust: LB, reads: { header: "forwarded" } });
    const who = new Hopwalk({ proxies: [nginx] }).resolve({
      connection: tcp("10.10.3.21"),
      headers: headersOf({ forwarded }),
    });
    expect(who.explain().split("\n").at(-1)).toBe(
      read === undefined
        ? "read forwarded: address, 11 characters, 203.0.113.7"
        : `read forwarded: ${read}. With header, hopwalk reads a single address there. For entries such as for=203.0.113.7, write reads: { forwarded: 1 }`,
    );
  });

  it.each([
    ["for=203.0.113.7;proto=https", undefined, "address, 27 characters, 203.0.113.7"],
    [
      "for=203.0.113.7",
      "a;b",
      "invalid, 15 characters, because Host has a character that no host name has",
    ],
    ["proto=https", undefined, "missing, because its entry has no for"],
    ["for=_a1b2", undefined, "missing, because its entry has a hidden name in place of an address"],
    [
      "203.0.113.7",
      undefined,
      "invalid, 11 characters, because it isn't an entry such as for=203.0.113.7",
    ],
    ["for=example", undefined, "invalid, 11 characters, because its for is no address"],
  ])("says what an entry of Forwarded holds: %s", (forwarded, host, read) => {
    const nginx = proxy({ name: "nginx", trust: LB, reads: { forwarded: 1 } });
    const who = new Hopwalk({ proxies: [nginx] }).resolve({
      connection: tcp("10.10.3.21"),
      headers: headersOf({ forwarded, ...(host === undefined ? {} : { host }) }),
    });
    expect(who.explain().split("\n").at(-1)).toBe(`read forwarded: ${read}`);
  });

  it("counts the addresses that nearer proxies read", () => {
    const behind = proxy({
      name: "behind",
      trust: ["198.51.100.0/24"],
      reads: { forwardedFor: 1 },
    });
    const who = new Hopwalk({ proxies: [alb(), behind] }).resolve({
      connection: tcp("10.10.3.21"),
      headers: headersOf({ "x-forwarded-for": "198.51.100.9" }),
    });
    expect(who.explain().split("\n").slice(-2)).toEqual([
      "read x-forwarded-for: address, 12 characters, 198.51.100.9",
      "read x-forwarded-for: 1 of 2 addresses",
    ]);
  });

  it("keeps a read that differs from an earlier one only in length: Acme's entry repeating the edge's address", () => {
    const who = hopwalk.resolve({
      connection: tcp("10.10.3.21"),
      headers: headersOf({
        "x-forwarded-for": "172.68.4.9, 172.68.4.9",
        "acme-client-ip": "203.0.113.7",
      }),
    });
    expect(who.explain()).toContain("read x-forwarded-for: address, 11 characters, 172.68.4.9");
    expect(who.explain()).toContain("read x-forwarded-for: address, 10 characters, 172.68.4.9");
  });

  const anywhere = { trust: LB, required: false } as const;
  it.each<[string, readonly AnyProxy[], string]>([
    ["no proxies", [], "x-forwarded-for, x-real-ip, cf-connecting-ip"],
    [
      "a proxy that reads another header",
      [proxy({ name: "nginx", ...anywhere, reads: { forwardedFor: 1 } })],
      "x-real-ip, cf-connecting-ip",
    ],
    [
      "a proxy that reads one as text",
      [
        defineProxy({
          name: "gateway",
          ...anywhere,
          reads: { headers: ["X-Real-IP"], values: ["CF-Connecting-IP"] },
          read: (at) => at.header("X-Real-IP"),
        }),
      ],
      "x-forwarded-for",
    ],
    [
      "a oneOf whose members read them",
      [
        oneOf({
          name: "front",
          required: false,
          members: [
            proxy({ name: "nginx", trust: ["10.1.0.0/16"], reads: { header: "x-real-ip" } }),
            proxy({ name: "cdn", trust: ["10.2.0.0/16"], reads: { header: "cf-connecting-ip" } }),
          ],
        }),
      ],
      "x-forwarded-for",
    ],
    [
      "a oneOf with a list whose second proxy reads one",
      [
        oneOf({
          name: "front",
          required: false,
          members: [
            [
              proxy({ name: "nginx", trust: ["10.1.0.0/16"], reads: { forwardedFor: 1 } }),
              proxy({ name: "cdn", trust: ["10.2.0.0/16"], reads: { header: "cf-connecting-ip" } }),
            ],
            proxy({ name: "gateway", trust: ["10.3.0.0/16"], reads: { forwardedFor: 1 } }),
          ],
        }),
      ],
      "x-real-ip",
    ],
  ])("names the address headers that no setting reads: %s", (_, proxies, names) => {
    const who = new Hopwalk({ proxies }).resolve({
      connection: tcp("198.51.100.4"),
      headers: headersOf({
        "cf-connecting-ip": "192.0.2.1",
        "x-real-ip": "secret-looking-value",
        "x-forwarded-for": "192.0.2.1",
        "x-other": "192.0.2.1",
      }),
    });
    const text = who.explain();
    expect(text.split("\n").at(-1)).toBe(
      `headers that no setting reads: ${names}; a visitor can send such headers too`,
    );
    expect(text).not.toContain("secret-looking-value");
  });

  it("looks for the headers that no setting reads only when it is called, and does without them once the request is gone", () => {
    const get = vi.fn((_: string): string | null => null);
    const who = new Hopwalk().resolve({ connection: tcp("198.51.100.4"), headers: { get } });
    expect(get).not.toHaveBeenCalled();
    get.mockImplementation(() => {
      throw new Error("the request is gone");
    });
    expect(who.explain().split("\n")).toEqual([
      "connection: TCP 198.51.100.4",
      "client: 198.51.100.4 via connection, STRONG",
      "fully trusted: yes",
    ]);
    expect(get).toHaveBeenCalled();
  });
});

describe("visitor", () => {
  const WRITE_WEAK = "write minimumAssurance: Assurance.WEAK in the settings";
  const cdn = (required?: false) =>
    proxy({
      name: "cdn",
      trust: ["172.64.0.0/13"],
      reads: { header: "x-cdn-client" },
      required,
      healthCheck: { userAgent: "Health-Check/1" },
    });
  const direct = { connection: tcp("198.51.100.4"), headers: headersOf() };
  const viaCdn = {
    connection: tcp("172.68.4.9"),
    headers: headersOf({ "x-cdn-client": "203.0.113.7" }),
  };
  const healthCheck = {
    connection: tcp("172.68.4.9"),
    headers: headersOf({ "user-agent": "Health-Check/1" }),
  };
  const lambda = {
    connection: { kind: ConnectionKind.PLATFORM, name: "aws-lambda", address: "203.0.113.7" },
    headers: headersOf(),
  };

  it.each<
    [string, readonly AnyProxy[], Assurance | undefined, HopwalkInput, string | undefined, string?]
  >([
    ["a STRONG one, nothing written", [], undefined, direct, "198.51.100.4"],
    ["a STRONG one, STRONG written", [], Assurance.STRONG, direct, "198.51.100.4"],
    ["a STRONG one, WEAK written", [], Assurance.WEAK, direct, "198.51.100.4"],
    ["a WEAK one, WEAK written", [cdn()], Assurance.WEAK, viaCdn, "203.0.113.7"],
    [
      "a WEAK one, nothing written",
      [cdn()],
      undefined,
      viaCdn,
      undefined,
      `so visitor is undefined on every request; describeSettings() says what can. If WEAK is enough, as for logs and ordinary rate limits, ${WRITE_WEAK}`,
    ],
    [
      "a WEAK one, where others can be STRONG",
      [cdn(false)],
      Assurance.STRONG,
      viaCdn,
      undefined,
      `so visitor is undefined for them. describeSettings() shows which proxy makes it WEAK. If only visitors who come another way should pass, change nothing. Otherwise ${WRITE_WEAK}`,
    ],
    [
      "a platform's",
      [],
      undefined,
      lambda,
      undefined,
      `every client on aws-lambda is WEAK, so visitor is undefined there; ${WRITE_WEAK}, or, where the input is built, give treatAsStrong`,
    ],
    ["a platform's, WEAK written", [], Assurance.WEAK, lambda, "203.0.113.7"],
    ["one that went around the proxy", [cdn()], Assurance.WEAK, direct, undefined],
    ["a health check", [cdn()], Assurance.WEAK, healthCheck, undefined],
    [
      "none in a request that can't be read",
      [cdn()],
      Assurance.WEAK,
      unreadableInput(),
      undefined,
      "something that isn't an input",
    ],
    [
      "that of a proxy that seems to be missing from the settings",
      [],
      undefined,
      { connection: tcp("127.0.0.1"), headers: headersOf({ "x-forwarded-for": "192.0.2.1" }) },
      undefined,
      "not through a proxy that your settings name",
    ],
  ])("is the client that the settings ask for: %s", (...row) => {
    const [, proxies, minimumAssurance, input, ip, warning] = row;
    const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
    const who = new Hopwalk({ proxies, minimumAssurance, onWarning }).resolve(input);
    expect(who.visitor?.ip).toBe(ip);
    expect(who.visitor).toBe(ip === undefined ? undefined : who.client);
    expect(onWarning.mock.calls.map(([{ message }]) => message)).toEqual(
      warning === undefined ? [] : [expect.stringContaining(warning)],
    );
  });

  it("isn't read by what only lists the fields of a result, since reading it can warn", () => {
    const onWarning = vi.fn();
    const who = new Hopwalk({ proxies: [cdn()], onWarning }).resolve(viaCdn);
    expect({ ...who }).not.toHaveProperty("visitor");
    expect(JSON.stringify(who)).not.toContain("visitor");
    expect(onWarning).not.toHaveBeenCalled();
  });
});

describe("clientWith", () => {
  it("returns the client when its assurance is at least the one asked for and the result is fully trusted, with no warning", () => {
    const onWarning = vi.fn();
    const who = ours(onWarning).resolve(viaAcme());
    expect(who.clientWith({ minimumAssurance: Assurance.WEAK })).toEqual({
      ip: "203.0.113.7",
      version: 4,
      via: "acme",
      assurance: "WEAK",
      infrastructure: false,
    });
    expect(onWarning).not.toHaveBeenCalled();
  });

  it("relaxes the stop, platform and proxy conditions with requireFullyTrusted: false", () => {
    const bypass = ours().resolve({
      connection: tcp("10.10.3.21"),
      headers: headersOf({ "x-forwarded-for": "198.51.100.9" }),
    });
    expect(bypass.clientWith({ minimumAssurance: Assurance.STRONG })).toBeUndefined();
    expect(
      bypass.clientWith({ minimumAssurance: Assurance.STRONG, requireFullyTrusted: false }),
    ).toMatchObject({
      ip: "198.51.100.9",
      via: "load-balancer",
    });
    const foreign = ours().resolve(viaAcme({ "acme-script": "example.com" }));
    expect(
      foreign.clientWith({
        minimumAssurance: Assurance.WEAK,
        requireFullyTrusted: false,
      })?.ip,
    ).toBe("203.0.113.7");
  });

  it("never returns infrastructure, even relaxed: a health check gives nothing", () => {
    const health = ours().resolve({
      connection: tcp("10.10.3.21"),
      headers: headersOf({ "user-agent": "Health-Check/1" }),
    });
    expect(health.client?.infrastructure).toBe(true);
    expect(
      health.clientWith({
        minimumAssurance: Assurance.WEAK,
        requireFullyTrusted: false,
      }),
    ).toBeUndefined();
    const worker = ours().resolve(viaAcme({ "acme-client-ip": "2a06:98c0:3600::103" }));
    expect(
      worker.clientWith({
        minimumAssurance: Assurance.WEAK,
        requireFullyTrusted: false,
      }),
    ).toBeUndefined();
  });

  it("takes a STRONG client where WEAK is enough", () => {
    const onWarning = vi.fn();
    const who = new Hopwalk({ onWarning }).resolve({
      connection: tcp("203.0.113.7"),
      headers: headersOf(),
    });
    expect(who.clientWith({ minimumAssurance: Assurance.WEAK })).toMatchObject({
      ip: "203.0.113.7",
      assurance: "STRONG",
    });
    expect(onWarning).not.toHaveBeenCalled();
  });

  it("gives a platform's address where WEAK is enough; where STRONG is asked for, nothing and one warning that says what to do", () => {
    const onWarning = vi.fn();
    const who = new Hopwalk({ onWarning }).resolve({
      connection: { kind: ConnectionKind.PLATFORM, name: "aws-lambda", address: "203.0.113.7" },
      headers: headersOf(),
    });
    expect(who.clientWith({ minimumAssurance: Assurance.WEAK })).toMatchObject({
      ip: "203.0.113.7",
      assurance: "WEAK",
    });
    expect(onWarning).not.toHaveBeenCalled();
    expect(who.clientWith({ minimumAssurance: Assurance.STRONG })).toBeUndefined();
    who.clientWith({ minimumAssurance: Assurance.STRONG });
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "ASSURANCE_UNREACHABLE",
    ]);
    const message: string = onWarning.mock.calls[0]?.[0].message;
    for (const part of ["hopwalk:", "aws-lambda", "WEAK", "treatAsStrong"])
      expect(message).toContain(part);
  });

  it("gives a platform's address where STRONG is asked for and the connection says why it is, without a warning", () => {
    const onWarning = vi.fn();
    const who = new Hopwalk({ onWarning }).resolve({
      connection: {
        kind: ConnectionKind.PLATFORM,
        name: "aws-lambda",
        address: "203.0.113.7",
        treatAsStrong: "only the function URL may invoke the function",
      },
      headers: headersOf(),
    });
    expect(who.clientWith({ minimumAssurance: Assurance.STRONG })?.ip).toBe("203.0.113.7");
    expect(onWarning).not.toHaveBeenCalled();
  });

  it("warns once when no via can reach the assurance: STRONG behind the default Acme proxy", () => {
    const onWarning = vi.fn();
    const who = ours(onWarning).resolve(viaAcme());
    expect(who.clientWith({ minimumAssurance: Assurance.STRONG })).toBeUndefined();
    who.clientWith({ minimumAssurance: Assurance.STRONG });
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "ASSURANCE_UNREACHABLE",
    ]);
    expect(onWarning.mock.calls[0]?.[0].message.startsWith("hopwalk:")).toBe(true);
  });

  it("counts requireFullyTrusted: false in reachability: a bypass then gives load-balancer strong", () => {
    const onWarning = vi.fn();
    ours(onWarning)
      .resolve(viaAcme())
      .clientWith({ minimumAssurance: Assurance.STRONG, requireFullyTrusted: false });
    expect(onWarning).not.toHaveBeenCalled();
  });

  it("counts a required function as possibly not required, so it names the proxy", () => {
    const onWarning = vi.fn();
    const hosts = new Hopwalk({
      proxies: [
        alb(),
        acme({
          trust: acmeRanges,
          required: (input) => input.headers.get("host") !== "direct.example.com",
        }),
      ],
      onWarning,
    });
    hosts.resolve(viaAcme()).clientWith({ minimumAssurance: Assurance.STRONG });
    expect(onWarning.mock.calls.map(([warning]) => [warning.code, warning.message])).toEqual([
      ["ASSURANCE_UNREACHABLE", expect.stringContaining('through "acme" never has a STRONG')],
    ]);
  });

  describe("STRONG, when only some visitors can have it", () => {
    const FROM_CDN = "172.68.4.9";
    const cdn = (required: boolean) =>
      proxy({
        name: "cdn",
        trust: ["172.64.0.0/13"],
        reads: { header: "x-cdn-client" },
        required,
      });
    const lan = (required?: boolean) =>
      proxy({ name: "lan", trust: ["10.20.0.0/16"], reads: { forwardedFor: 1 }, required });
    const balancer = (
      exclusive: boolean,
      options: { required?: boolean } = { required: exclusive },
    ) =>
      proxy({
        name: "balancer",
        trust: exclusive
          ? ipRanges(["10.10.0.0/16"], { exclusive: "only it connects" })
          : ["10.10.0.0/16"],
        reads: { forwardedFor: 1 },
        ...options,
      });
    const names = (name: string) =>
      `hopwalk: a visitor who comes through "${name}" never has a STRONG address with these settings, so clientWith({ minimumAssurance: "STRONG" }) returns nothing for them. describeSettings() shows which proxy makes it WEAK. If only visitors who come another way should pass, change nothing. Otherwise ask for "WEAK". See https://github.com/Gamote/hopwalk/blob/main/docs/reference/codes.md#assurance_unreachable`;
    const request = (connection: Connection, forwardedFor = "") => ({
      connection,
      headers: headersOf({ "x-cdn-client": "203.0.113.7", "x-forwarded-for": forwardedFor }),
    });
    const direct = request(tcp("198.51.100.4"));
    const viaCdn = request(tcp(FROM_CDN));
    const viaBalancer = request(tcp("10.10.3.21"), "203.0.113.7");
    const viaBoth = request(tcp("10.10.3.21"), `203.0.113.7, ${FROM_CDN}`);
    const lambda = request({
      kind: ConnectionKind.PLATFORM,
      name: "aws-lambda",
      address: FROM_CDN,
    });

    it.each<[string, readonly AnyProxy[], readonly HopwalkInput[], readonly unknown[]]>([
      ["through a CDN that isn't required", [cdn(false)], [viaCdn, viaCdn], [names("cdn")]],
      ["directly", [cdn(false)], [direct], []],
      ["behind a load balancer", [balancer(true), cdn(false)], [viaBoth], [names("cdn")]],
      [
        "through two of them, each named once",
        [balancer(false), cdn(false)],
        [viaBoth, viaBalancer, viaBoth, viaBalancer],
        [names("cdn"), names("balancer")],
      ],
      [
        "through one that isn't required, before another that can give it",
        [lan(false), balancer(true)],
        [request(tcp("10.20.0.9"), "203.0.113.7, 10.10.3.21"), viaBalancer],
        [names("lan")],
      ],
      [
        "through a member of a oneOf, the other of which can give it",
        [oneOf({ name: "front", members: [lan(), balancer(true, {})] })],
        [request(tcp("10.20.0.9"), "203.0.113.7"), viaBalancer],
        [names("lan")],
      ],
      [
        "through a required CDN, where nobody can have it",
        [cdn(true)],
        [viaCdn],
        [expect.stringContaining("returns nothing on every request")],
      ],
      [
        "on a platform where nobody can have it",
        [cdn(false)],
        [lambda],
        [expect.stringContaining("every client on aws-lambda is WEAK")],
      ],
    ])("names the proxy they came through: %s", (_, proxies, requests, messages) => {
      const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
      const hopwalk = new Hopwalk({ proxies, onWarning });
      for (const input of requests)
        hopwalk.resolve(input).clientWith({ minimumAssurance: Assurance.STRONG });
      expect(onWarning.mock.calls).toEqual(
        messages.map((message) => [{ code: "ASSURANCE_UNREACHABLE", message }]),
      );
    });

    it.each<[string, readonly AnyProxy[], HopwalkInput]>([
      ["through one proxy", [cdn(false)], viaCdn],
      ["for everybody", [cdn(true)], viaCdn],
      ["on a platform", [cdn(false)], lambda],
    ])(
      "is named once for visitor and once for clientWith, whichever came first: %s",
      (_, proxies, input) => {
        const visitor = (who: ClientAddress) => who.visitor;
        const clientWith = (who: ClientAddress) =>
          who.clientWith({ minimumAssurance: Assurance.STRONG });
        const inOrder = (first: typeof visitor, second: typeof visitor) => {
          const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
          const who = new Hopwalk({ proxies, onWarning }).resolve(input);
          for (const ask of [first, second, first, second]) expect(ask(who)).toBeUndefined();
          return onWarning.mock.calls.map(([{ message }]) => /, so (\w+)/.exec(message)?.[1]);
        };
        expect(inOrder(visitor, clientWith)).toEqual(["visitor", "clientWith"]);
        expect(inOrder(clientWith, visitor)).toEqual(["clientWith", "visitor"]);
      },
    );

    describe("through a proxy whose trust is a function", () => {
      const LAN = ipRanges(["10.30.0.0/16"]);
      const gateway = () =>
        defineProxy({
          name: "gateway",
          credentials: ["proof"],
          trust: (at) =>
            at.credential("proof", ({ headers }) => headers.get("x-gateway-proof") === "yes") ??
            at.inRanges(LAN),
          reads: { headers: ["x-gateway-client"] },
          read: (at) => at.header("x-gateway-client"),
        });
      const viaGateway = (proof?: "yes", forwardedFor?: string) => ({
        connection: tcp("10.30.0.4"),
        headers: headersOf({
          "x-gateway-client": "203.0.113.7",
          ...(proof === undefined ? {} : { "x-gateway-proof": proof }),
          ...(forwardedFor === undefined ? {} : { "x-forwarded-for": forwardedFor }),
        }),
      });
      const warned = (
        proxies: readonly AnyProxy[],
        requests: readonly HopwalkInput[],
        ask: (who: ClientAddress) => unknown = (who) => who.visitor,
        minimumAssurance?: Assurance,
      ) => {
        const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
        const hopwalk = new Hopwalk({ proxies, onWarning, minimumAssurance });
        const answers = requests.map((input) => ask(hopwalk.resolve(input)) !== undefined);
        return { answers, warnings: onWarning.mock.calls.map(([warning]) => warning) };
      };

      it("names the proxy once, and only when the function gave no proof", () => {
        const strong = warned([gateway()], [viaGateway("yes")]);
        expect(strong).toEqual({ answers: [true], warnings: [] });
        const both = warned([gateway()], [viaGateway("yes"), viaGateway(), viaGateway()]);
        expect(both).toEqual({
          answers: [true, false, false],
          warnings: [
            {
              code: "ASSURANCE_UNREACHABLE",
              message:
                'hopwalk: a visitor came through "gateway", whose trust function made the address WEAK, so visitor is undefined for them. If only visitors with a STRONG address should pass, change nothing. Otherwise write minimumAssurance: Assurance.WEAK in the settings, or give the function a check that makes it STRONG, such as at.credential. See https://github.com/Gamote/hopwalk/blob/main/docs/reference/codes.md#assurance_unreachable',
            },
          ],
        });
      });

      it("names it for clientWith as well, and not where WEAK is enough", () => {
        const asks = (minimumAssurance: Assurance) => (who: ClientAddress) =>
          who.clientWith({ minimumAssurance });
        expect(warned([gateway()], [viaGateway()], asks(Assurance.STRONG)).warnings).toEqual([
          {
            code: "ASSURANCE_UNREACHABLE",
            message: expect.stringContaining('Otherwise ask for "WEAK", or give the function'),
          },
        ]);
        for (const quiet of [
          warned([gateway()], [viaGateway()], asks(Assurance.WEAK)),
          warned([gateway()], [viaGateway()], undefined, Assurance.WEAK),
        ])
          expect(quiet).toEqual({ answers: [true], warnings: [] });
      });

      it("names the member of a oneOf, and first the proxy that can never give it", () => {
        const member = oneOf({ name: "front", members: [lan(), gateway()] });
        expect(warned([member], [viaGateway()]).warnings).toEqual([
          expect.objectContaining({ message: expect.stringContaining('through "gateway", whose') }),
        ]);
        const behindLan = {
          connection: tcp("10.20.0.9"),
          headers: headersOf({ "x-forwarded-for": "10.30.0.4", "x-gateway-client": "203.0.113.7" }),
        };
        expect(warned([lan(false), gateway()], [behindLan]).warnings).toEqual([
          expect.objectContaining({ message: expect.stringContaining('through "lan" never has') }),
        ]);
      });

      it("leaves the reason to PROXY_NOT_IN_SETTINGS when the function gave its proof", () => {
        const input = {
          connection: tcp("10.30.0.4"),
          headers: headersOf({
            "x-gateway-client": "10.99.0.1",
            "x-gateway-proof": "yes",
            "x-forwarded-for": "203.0.113.7, 10.99.0.1",
          }),
        };
        const { answers, warnings } = warned([gateway()], [input]);
        expect(answers).toEqual([false]);
        expect(warnings.map(({ code }) => code)).toEqual(["PROXY_NOT_IN_SETTINGS"]);
      });
    });

    it("stays silent where WEAK is asked for, or a result that isn't fully trusted is taken", () => {
      const onWarning = vi.fn();
      const who = new Hopwalk({ proxies: [cdn(false)], onWarning }).resolve(viaCdn);
      expect(who.clientWith({ minimumAssurance: Assurance.WEAK })?.ip).toBe("203.0.113.7");
      who.clientWith({ minimumAssurance: Assurance.STRONG, requireFullyTrusted: false });
      expect(onWarning).not.toHaveBeenCalled();
    });
  });

  it.each([
    ["no argument", undefined],
    ["no minimumAssurance", {}],
    ["a misspelt assurance", { minimumAssurance: "weak" }],
    ["a list", { minimumAssurance: ["STRONG", "WEAK"] }],
    ["an inherited name", { minimumAssurance: "toString" }],
  ])("returns nothing for %s at run time, and warns once with what it takes", (_, accept) => {
    const onWarning = vi.fn();
    const who = ours(onWarning).resolve(viaAcme());
    expect(who.clientWith(accept as never)).toBeUndefined();
    who.clientWith(accept as never);
    expect(onWarning.mock.calls.map(([warning]) => [warning.code, warning.message])).toEqual([
      ["ASSURANCE_UNREACHABLE", expect.stringContaining("minimumAssurance: Assurance.WEAK")],
    ]);
  });

  it("warns through console.warn once per code without onWarning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // A host's test setup may already have replaced console.warn with a shared mock.
    warn.mockClear();
    const who = ours().resolve(viaAcme());
    who.clientWith({ minimumAssurance: Assurance.STRONG });
    who.clientWith({ minimumAssurance: Assurance.STRONG });
    const unreachable = warn.mock.calls.filter(([message]) =>
      String(message).includes("can give a fully trusted client"),
    );
    warn.mockRestore();
    expect(unreachable).toHaveLength(1);
  });

  it.each([
    [
      "throws",
      () => {
        throw new Error("broken handler");
      },
    ],
    ["returns a rejected promise", async () => Promise.reject(new Error("broken handler"))],
  ])("never fails on a warning handler that %s", async (_, onWarning) => {
    const unhandled = vi.fn();
    process.once("unhandledRejection", unhandled);
    const who = ours(onWarning).resolve(viaAcme());
    expect(who.clientWith({ minimumAssurance: Assurance.STRONG })).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe("rateLimitKey", () => {
  const FROM_LB = "10.10.3.21";
  const CHOSEN = "192.0.2.1";
  /** Objects when the header names a stranger, as a CDN's preset does for somebody else's script. */
  const objecting = (
    options: { readonly name?: string; readonly trust?: string; readonly repeats?: boolean } = {},
  ) =>
    defineProxy({
      name: options.name ?? "cdn",
      trust: [options.trust ?? "172.64.0.0/13"],
      reads: { forwardedFor: 1, values: ["x-stranger"] },
      ...(options.repeats ? { repeats: true } : {}),
      anomalies: { STRANGER: AnomalyClass.INTEGRITY },
      read: (at) => {
        const report = at.forwardedFor(1);
        if (report.address !== undefined && report.address === at.value("x-stranger"))
          at.notFullyTrusted("STRANGER");
        return report;
      },
    });
  const optional = proxy({
    name: "optional",
    trust: ["10.30.0.0/16"],
    reads: { forwardedFor: 1 },
    required: false,
  });
  const keyFor = (
    proxies: readonly AnyProxy[],
    connection: Connection,
    headers: Record<string, string> = {},
    sizes?: { readonly ipv4?: number; readonly ipv6?: number },
  ) =>
    new Hopwalk({ proxies, onWarning: () => {} })
      .resolve({ connection, headers: headersOf(headers) })
      .rateLimitKey(sizes);

  it.each<[string, Parameters<typeof keyFor>, string]>([
    ["a visitor", [[alb()], tcp(FROM_LB), { "x-forwarded-for": "203.0.113.7" }], "203.0.113.7"],
    [
      "a visitor whose address is only WEAK",
      [[objecting()], tcp("172.68.4.9"), { "x-forwarded-for": "203.0.113.7" }],
      "203.0.113.7",
    ],
    [
      "a visitor over IPv6, whose network it is",
      [[alb()], tcp(FROM_LB), { "x-forwarded-for": "2001:db8:1:2:3:4:5:6" }],
      "2001:db8:1:2::/64",
    ],
    [
      "sizes of your own",
      [[alb()], tcp(FROM_LB), { "x-forwarded-for": "2001:db8:1:2:3:4:5:6" }, { ipv6: 56 }],
      "2001:db8:1::/56",
    ],
    [
      "one size of your own, which leaves the other",
      [[alb()], tcp(FROM_LB), { "x-forwarded-for": "2001:db8:1:2:3:4:5:6" }, { ipv4: 24 }],
      "2001:db8:1:2::/64",
    ],
    [
      "somebody who went around the outer proxy, by the address that the inner one saw",
      [[alb(), objecting()], tcp(FROM_LB), { "x-forwarded-for": `${CHOSEN}, 198.51.100.4` }],
      "198.51.100.4",
    ],
    [
      "somebody who went around every proxy",
      [[alb()], tcp("198.51.100.4"), { "x-forwarded-for": CHOSEN }],
      "198.51.100.4",
    ],
    ["a proxy without its header", [[alb()], tcp(FROM_LB)], FROM_LB],
    [
      "an address that a proxy objected to, which a stranger chose",
      [
        [alb(), objecting()],
        tcp(FROM_LB),
        { "x-forwarded-for": `${CHOSEN}, 172.68.4.9`, "x-stranger": CHOSEN },
      ],
      FROM_LB,
    ],
    [
      "the same with an optional proxy further out that wasn't used",
      [
        [objecting({ trust: "10.10.0.0/16" }), optional],
        tcp(FROM_LB),
        { "x-forwarded-for": CHOSEN, "x-stranger": CHOSEN },
      ],
      FROM_LB,
    ],
    [
      "the same with a required one further out that wasn't used",
      [
        [objecting({ trust: "10.10.0.0/16" }), alb()],
        tcp(FROM_LB),
        { "x-forwarded-for": CHOSEN, "x-stranger": CHOSEN },
      ],
      FROM_LB,
    ],
    [
      "an objection to a proxy's address, and one more proxy that reports the last address",
      [
        [objecting({ trust: "10.10.0.0/16" }), optional],
        tcp(FROM_LB),
        { "x-forwarded-for": `${CHOSEN}, 10.30.0.9`, "x-stranger": "10.30.0.9" },
      ],
      FROM_LB,
    ],
    [
      "an objection in an earlier round of a proxy that repeats",
      [
        [objecting({ name: "nodes", trust: "10.10.0.0/16", repeats: true })],
        tcp(FROM_LB),
        { "x-forwarded-for": `${CHOSEN}, 10.10.0.9`, "x-stranger": "10.10.0.9" },
      ],
      FROM_LB,
    ],
    [
      "an IPv4 visitor of an IPv6 server behind NAT64",
      [[], tcp("64:ff9b::cb00:7107")],
      "203.0.113.7",
    ],
    ["a Unix socket without a visitor", [[], { kind: ConnectionKind.UNIX_SOCKET }], "unknown"],
    [
      "a platform that gave the address",
      [[], { kind: ConnectionKind.PLATFORM, name: "lambda", address: "203.0.113.7" }],
      "203.0.113.7",
    ],
  ])("counts %s", (_, sent, key) => {
    expect(keyFor(...sent)).toBe(key);
  });

  it("counts a request that hopwalk couldn't read as unknown", () => {
    const who = new Hopwalk({ onWarning: () => {} }).resolve(unreadableInput());
    expect(who.rateLimitKey()).toBe("unknown");
  });

  describe("with a size that no network has", () => {
    const [IPV4, IPV6] = ["203.0.113.7", "2001:db8:1:2:3:4:5:6"];
    const [WHOLE, NETWORK] = [IPV4, "2001:db8:1:2::/64"];
    const uses32 = (problem: string) =>
      `RATE_LIMIT_SIZE_INVALID: rateLimitKey ${problem}. A size is a whole number from 1 to 32, so it uses 32 instead`;
    const uses64 = (problem: string) =>
      `RATE_LIMIT_SIZE_INVALID: rateLimitKey ${problem}. A size is a whole number from 1 to 128, so it uses 64 instead`;
    const unreadable = {
      ipv4: 24,
      get ipv6(): number {
        throw new Error("no configuration");
      },
    };

    it.each<[string, unknown, readonly [string, string], readonly string[]]>([
      ["nothing", { ipv4: 0 }, [WHOLE, NETWORK], [uses32("got 0 for ipv4")]],
      ["less than nothing", { ipv6: -56 }, [WHOLE, NETWORK], [uses64("got -56 for ipv6")]],
      ["more than IPv4 has", { ipv4: 33 }, [WHOLE, NETWORK], [uses32("got 33 for ipv4")]],
      ["more than IPv6 has", { ipv6: 200 }, [WHOLE, NETWORK], [uses64("got 200 for ipv6")]],
      ["half a bit", { ipv6: 56.5 }, [WHOLE, NETWORK], [uses64("got 56.5 for ipv6")]],
      ["no number", { ipv6: Number.NaN }, [WHOLE, NETWORK], [uses64("got NaN for ipv6")]],
      [
        "a text, which the message doesn't show",
        { ipv6: "56" },
        [WHOLE, NETWORK],
        [uses64("got a value of type string for ipv6")],
      ],
      ["null", { ipv4: null }, [WHOLE, NETWORK], [uses32("got null for ipv4")]],
      ["undefined, as if left out", { ipv4: undefined, ipv6: undefined }, [WHOLE, NETWORK], []],
      ["null in place of the sizes, as if left out", null, [WHOLE, NETWORK], []],
      [
        "one that can't be read, beside a right one",
        unreadable,
        ["203.0.113.0/24", NETWORK],
        [uses64("couldn't read ipv6")],
      ],
      [
        "a wrong one beside a right one",
        { ipv4: 33, ipv6: 56 },
        [WHOLE, "2001:db8:1::/56"],
        [uses32("got 33 for ipv4")],
      ],
      [
        "two wrong ones",
        { ipv4: 64, ipv6: 0 },
        [WHOLE, NETWORK],
        [uses32("got 64 for ipv4"), uses64("got 0 for ipv6")],
      ],
    ])("counts by the usual one, and warns once: %s", (_, sizes, keys, expected) => {
      const warnings: string[] = [];
      const hopwalk = new Hopwalk({
        onWarning: ({ code, message }) =>
          void warnings.push(
            `${code}: ${message.slice("hopwalk: ".length, message.indexOf(". See "))}`,
          ),
      });
      const key = (ip: string) =>
        hopwalk
          .resolve({ connection: tcp(ip), headers: headersOf() })
          .rateLimitKey(sizes as Partial<NetworkSizes>);
      expect([key(IPV4), key(IPV6)]).toEqual(keys);
      expect([key(IPV4), key(IPV6)]).toEqual(keys);
      expect(warnings).toEqual(expected);
    });
  });
});
