import { awsAlb } from "@hopwalk/proxy-aws-alb";
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";
import { ConnectionKind, Hopwalk, ipRanges, parseIp, proxy } from "hopwalk";
import { describe, expect, it } from "vitest";

// One regression test per class of published vulnerability in client-address code.

const LB = ipRanges(["10.10.0.0/16"], {
  exclusive: "the task security group admits only the load balancer",
});
const tcp = (address: string) => ({ kind: ConnectionKind.TCP, address }) as const;
const chain = new Hopwalk({
  proxies: [awsAlb({ trust: LB }), cloudflare({ trust: cloudflareRanges })],
});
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

  it("loose address spellings: octal, hexadecimal, short and zone forms are never addresses", () => {
    for (const text of ["0177.0.0.1", "0x7f.0.0.1", "127.1", "2130706433", "fe80::1%25eth0"]) {
      expect(parseIp(text)).toBeUndefined();
    }
  });
});
