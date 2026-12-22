import { nodeInput } from "@hopwalk/adapter-node";
import { awsAlb } from "@hopwalk/proxy-aws-alb";
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";
import { Assurance, ConnectionKind, Hopwalk, ipRanges, parseIp, proxy } from "hopwalk";
import { describe, expect, it } from "vitest";

// One regression test per class of published vulnerability in client-address code.

const LB = ipRanges(["10.10.0.0/16"], {
  exclusive: "the task security group admits only the load balancer",
});
const tcp = (address: string) => ({ kind: ConnectionKind.TCP, address }) as const;
const chain = new Hopwalk({
  proxies: [awsAlb({ trust: LB }), cloudflare({ trust: cloudflareRanges })],
});
const VISITOR = "203.0.113.7";
const FAKED = "192.0.2.1";
const STRANGER = "198.51.100.4";
const behindNginx = new Hopwalk({
  proxies: [proxy({ name: "nginx", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } })],
});
/** A request from nginx, with these header lines as Node received them, names and values in turn. */
const fromNginx = (...rawHeaders: string[]) =>
  nodeInput({ socket: { remoteAddress: "10.10.3.21" }, rawHeaders });
const codes = (who: { anomalies: readonly { code: string }[] }) =>
  who.anomalies.map((anomaly) => anomaly.code);

describe("advisory classes", () => {
  it("IPv4-mapped addresses in ranges: a mapped peer matches the IPv4 range it maps to, by its bytes", () => {
    const nginx = new Hopwalk({
      proxies: [proxy({ name: "nginx", trust: ["127.0.0.0/8"], reads: { forwardedFor: 1 } })],
    });
    const who = nginx.resolve({
      connection: tcp("::ffff:127.0.0.1"),
      headers: new Headers({ "x-forwarded-for": "203.0.113.7" }),
    });
    expect(who.client?.ip).toBe("203.0.113.7");
    expect(who.connection.ip).toBe("127.0.0.1");
    expect(ipRanges(["10.0.0.0/8"]).has("::ffff:a00:1")).toBe(true);
    const outside = nginx.resolve({
      connection: tcp("::ffff:198.51.100.9"),
      headers: new Headers({ "x-forwarded-for": "203.0.113.7" }),
    });
    expect(outside.stoppedAt?.reason).toBe("NOT_TRUSTED");
    expect(() => ipRanges(["::ffff:10.0.0.0/8"])).toThrow(
      expect.objectContaining({ code: "INVALID_RANGE" }),
    );
  });

  it("a duplicated single-address header: never one of the two, the read fails", () => {
    const who = chain.resolve({
      connection: tcp("10.10.3.21"),
      headers: new Headers([
        ["x-forwarded-for", "203.0.113.7, 172.68.4.9"],
        ["cf-connecting-ip", "198.51.100.9"],
        ["cf-connecting-ip", "203.0.113.7"],
      ]),
    });
    expect(who.client).toBeUndefined();
    expect(codes(who)).toEqual(["DUPLICATE_HEADER", "REPORT_INVALID"]);
  });

  it("a forged leftmost X-Forwarded-For entry: never read, raises nothing", () => {
    const who = chain.resolve({
      connection: tcp("10.10.3.21"),
      headers: new Headers({
        "x-forwarded-for": "127.0.0.1, 1.1.1.1, 203.0.113.7, 172.68.4.9",
        "cf-connecting-ip": "203.0.113.7",
      }),
    });
    expect(who.client?.ip).toBe("203.0.113.7");
    expect(codes(who)).toEqual([]);
  });

  it("a missing header must not fall through to another one", () => {
    const who = chain.resolve({
      connection: tcp("10.10.3.21"),
      headers: new Headers({
        "x-forwarded-for": "198.51.100.66, 172.68.4.9",
        "x-real-ip": "198.51.100.66",
        "true-client-ip": "198.51.100.66",
      }),
    });
    expect(who.client).toBeUndefined();
    expect(who.stoppedAt).toEqual({ proxy: "cloudflare", reason: "REPORT_MISSING" });
  });

  it("a malformed entry mid-list: only the entries the proxies read are parsed", () => {
    const who = chain.resolve({
      connection: tcp("10.10.3.21"),
      headers: new Headers({
        "x-forwarded-for": `${"x".repeat(4000)}, not an address, 203.0.113.7, 172.68.4.9`,
        "cf-connecting-ip": "203.0.113.7",
      }),
    });
    expect(who.client?.ip).toBe("203.0.113.7");
    expect(codes(who)).toEqual([]);
    const reached = new Hopwalk({
      proxies: [proxy({ name: "google-lb", trust: ["35.191.0.0/16"], reads: { forwardedFor: 2 } })],
    }).resolve({
      connection: tcp("35.191.4.4"),
      headers: new Headers({ "x-forwarded-for": "203.0.113.7, 010.0.0.1, 34.120.0.1" }),
    });
    expect(reached.stoppedAt).toEqual({ proxy: "google-lb", reason: "REPORT_INVALID" });
  });

  it("a header believed without a look at who connects: a stranger's is never read, whatever it ends in", () => {
    const who = behindNginx.resolve({
      connection: tcp(STRANGER),
      headers: new Headers({ "x-forwarded-for": `${FAKED}, 10.10.3.3` }),
    });
    expect(who.clientWith({ minimumAssurance: Assurance.WEAK })).toBeUndefined();
    expect(who.client?.ip).toBe(STRANGER);
    expect(who.stoppedAt).toEqual({ proxy: "nginx", reason: "NOT_TRUSTED" });
  });

  it("a PROXY protocol address from anybody: a stranger's is never read", () => {
    const loadBalancer = proxy({
      name: "load-balancer",
      trust: ["10.10.0.0/16"],
      reads: { proxyProtocol: true },
    });
    const who = new Hopwalk({ proxies: [loadBalancer] }).resolve({
      connection: { kind: ConnectionKind.PROXY_PROTOCOL, address: STRANGER, source: FAKED },
      headers: new Headers(),
    });
    expect(who.clientWith({ minimumAssurance: Assurance.WEAK })).toBeUndefined();
    expect(who.stoppedAt).toEqual({ proxy: "load-balancer", reason: "NOT_TRUSTED" });
  });

  it("a platform guessed from the Host header: a stranger who picks the host is still a stranger", () => {
    const someHostsSkipCloudflare = new Hopwalk({
      proxies: [
        cloudflare({
          trust: cloudflareRanges,
          required: (input) => input.headers.get("host") !== "direct.example.com",
        }),
      ],
    });
    const visitorAt = (host: string) =>
      someHostsSkipCloudflare
        .resolve({
          connection: tcp(STRANGER),
          headers: new Headers({ host, "cf-connecting-ip": FAKED, "x-forwarded-for": FAKED }),
        })
        .clientWith({ minimumAssurance: Assurance.WEAK })?.ip;
    expect(visitorAt("api.example.com")).toBeUndefined();
    expect(visitorAt("direct.example.com")).toBe(STRANGER);
  });

  it("only the first of two X-Forwarded-For lines: the proxy's entry is in the last one", () => {
    const who = behindNginx.resolve(
      fromNginx("X-Forwarded-For", FAKED, "X-Forwarded-For", VISITOR),
    );
    expect(who.client?.ip).toBe(VISITOR);
  });

  it("a header name with underscores: another header, never the proxy's", () => {
    const both = behindNginx.resolve(
      fromNginx("X-Forwarded-For", VISITOR, "X_Forwarded_For", FAKED),
    );
    expect(both.client?.ip).toBe(VISITOR);
    const alone = behindNginx.resolve(fromNginx("X_Forwarded_For", FAKED));
    expect(alone.client).toBeUndefined();
    expect(alone.stoppedAt).toEqual({ proxy: "nginx", reason: "REPORT_MISSING" });
  });

  it("a Forwarded header beside the proxy's X-Forwarded-For: never read", () => {
    const who = behindNginx.resolve(
      fromNginx("Forwarded", `for=${FAKED}`, "X-Forwarded-For", `${FAKED}, ${VISITOR}`),
    );
    expect(who.client?.ip).toBe(VISITOR);
    expect(codes(who)).toEqual([]);
  });

  it("a proxy's header removed through Connection: no client, never the proxy's own address", () => {
    const readsRealIp = new Hopwalk({
      proxies: [proxy({ name: "nginx", trust: ["10.10.0.0/16"], reads: { header: "x-real-ip" } })],
    });
    const who = readsRealIp.resolve(fromNginx("Connection", "close, X-Real-IP"));
    expect(who.client).toBeUndefined();
    expect(who.stoppedAt).toEqual({ proxy: "nginx", reason: "REPORT_MISSING" });
  });

  it("a private address in the form of a public one: refused from the edge", () => {
    const edge = new Hopwalk({
      proxies: [
        proxy({ name: "edge", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 }, edge: true }),
      ],
    });
    for (const text of ["2002:7f00:1::", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "::7f00:1"]) {
      const who = edge.resolve(fromNginx("X-Forwarded-For", text));
      expect(who.client, text).toBeUndefined();
      expect(who.stoppedAt, text).toEqual({ proxy: "edge", reason: "REPORT_INVALID" });
    }
  });

  it("a very long header: read from the end, so its length costs nothing", () => {
    const spaces = behindNginx.resolve(
      fromNginx("X-Forwarded-For", `${" ".repeat(128_000)}, ${VISITOR}`),
    );
    expect(spaces.client?.ip).toBe(VISITOR);
    const entries = `${FAKED}, `.repeat(50_000);
    expect(behindNginx.resolve(fromNginx("X-Forwarded-For", entries + VISITOR)).client?.ip).toBe(
      VISITOR,
    );
    const spacesInside = behindNginx.resolve(
      fromNginx("X-Forwarded-For", `1${" ".repeat(128_000)}1`),
    );
    expect(spacesInside.stoppedAt?.reason).toBe("REPORT_INVALID");
  });

  it("loose address spellings: octal, hexadecimal, short and zone forms are never addresses", () => {
    for (const text of ["0177.0.0.1", "0x7f.0.0.1", "127.1", "2130706433", "fe80::1%25eth0"]) {
      expect(parseIp(text)).toBeUndefined();
    }
  });
});
