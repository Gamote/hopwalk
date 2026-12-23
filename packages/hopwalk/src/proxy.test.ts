import { describe, expect, it } from "vitest";
import { configErrorCode } from "../test/config-error-code.js";
import { loadBalancer } from "../test/example-proxies.js";
import { tcp, walkThrough } from "../test/walk-helpers.js";
import { ConfigErrorCode, ConnectionKind, ipRanges, proxy, specialRanges } from "./index.js";

const nginxRanges = ipRanges(specialRanges.loopback, {
  exclusive: "only nginx on this host listens",
});

describe("proxy", () => {
  it("reads the entry nginx appended, strong on an exclusive set", () => {
    const nginx = proxy({ name: "nginx", trust: nginxRanges, reads: { forwardedFor: 1 } });
    const result = walkThrough([nginx], {
      connection: tcp("127.0.0.1"),
      headers: { "x-forwarded-for": "198.51.100.66, 203.0.113.7" },
    });
    expect(result.caller).toEqual({
      ip: "203.0.113.7",
      via: "nginx",
      assurance: "STRONG",
      infrastructure: false,
    });
  });

  it("reads X-Real-IP, weak on ranges not declared exclusive", () => {
    const nginx = proxy({
      name: "nginx",
      trust: ["10.0.0.0/8"],
      reads: { header: "x-real-ip" },
    });
    const result = walkThrough([nginx], {
      connection: tcp("10.0.0.2"),
      headers: { "x-real-ip": "203.0.113.7" },
    });
    expect(result.caller).toEqual({
      ip: "203.0.113.7",
      via: "nginx",
      assurance: "WEAK",
      infrastructure: false,
    });
  });

  it("reads the entry that the proxy added to Forwarded, whatever stands before it", () => {
    const nginx = proxy({ name: "nginx", trust: nginxRanges, reads: { forwarded: 1 } });
    const result = walkThrough([nginx], {
      connection: tcp("127.0.0.1"),
      headers: {
        forwarded: [`for=198.51.100.66;by="`, `for="203.0.113.7:4711";proto=https`],
        "x-forwarded-for": "198.51.100.66",
      },
    });
    expect(result.caller).toEqual({
      ip: "203.0.113.7",
      via: "nginx",
      assurance: "STRONG",
      infrastructure: false,
    });
  });

  it("does not fall through to another header when its own is missing (advisory class: a missing header)", () => {
    const nginx = proxy({
      name: "nginx",
      trust: ["10.0.0.0/8"],
      reads: { header: "x-real-ip" },
    });
    const result = walkThrough([nginx], {
      connection: tcp("10.0.0.2"),
      headers: { "x-forwarded-for": "203.0.113.7", "true-client-ip": "198.51.100.1" },
    });
    expect(result.caller).toBeUndefined();
    expect(result.stoppedAt).toEqual({ proxy: "nginx", reason: "REPORT_MISSING" });
  });

  it("reads the client through an ingress behind a load balancer, weak on a shared pod network", () => {
    const ingress = proxy({
      name: "ingress-nginx",
      trust: ipRanges(["10.0.0.0/8"]),
      reads: { forwardedFor: 1 },
    });
    const alb = loadBalancer({ trust: ["10.10.0.0/16"] });
    const result = walkThrough([ingress, alb], {
      connection: tcp("10.0.4.4"),
      headers: { "x-forwarded-for": "203.0.113.7, 10.10.3.21" },
    });
    expect(result.caller).toEqual({
      ip: "203.0.113.7",
      via: "load-balancer",
      assurance: "WEAK",
      infrastructure: false,
    });
  });

  it("reads the PROXY source checked against the peer", () => {
    const nlb = proxy({
      name: "nlb",
      trust: ["10.10.0.0/20"],
      reads: { proxyProtocol: true },
    });
    const result = walkThrough([nlb], {
      connection: {
        kind: ConnectionKind.PROXY_PROTOCOL,
        address: "10.10.0.5",
        source: "203.0.113.7",
      },
    });
    expect(result.caller).toEqual({
      ip: "203.0.113.7",
      via: "nlb",
      assurance: "WEAK",
      infrastructure: false,
    });
  });

  it("drops a port only when allowed", () => {
    const input = { connection: tcp("10.0.0.2"), headers: { "x-real-ip": "203.0.113.7:51234" } };
    expect(
      walkThrough(
        [proxy({ name: "nginx", trust: ["10.0.0.0/8"], reads: { header: "x-real-ip" } })],
        input,
      ).stoppedAt?.reason,
    ).toBe("REPORT_INVALID");
    const withPort = proxy({
      name: "nginx",
      trust: ["10.0.0.0/8"],
      reads: { header: "x-real-ip" },
      allowPort: true,
    });
    expect(walkThrough([withPort], input).caller?.ip).toBe("203.0.113.7");
  });

  it("is named proxy by default", () => {
    const result = walkThrough([proxy({ trust: ["127.0.0.1/32"], reads: { forwardedFor: 1 } })], {
      connection: tcp("127.0.0.1"),
      headers: { "x-forwarded-for": "203.0.113.7" },
    });
    expect(result.caller?.via).toBe("proxy");
  });

  it("applies its own health check on the first proxy", () => {
    const nginx = proxy({
      name: "nginx",
      trust: nginxRanges,
      reads: { forwardedFor: 1 },
      healthCheck: { userAgent: "nginx-health/1" },
    });
    const result = walkThrough([nginx], {
      connection: tcp("127.0.0.1"),
      headers: { "user-agent": "nginx-health/1" },
    });
    expect(result.stoppedAt).toEqual({ proxy: "nginx", reason: "STARTED_AT_PROXY" });
  });

  it.each([
    ["no reads", undefined],
    ["null reads", null],
    ["two forms", { forwardedFor: 1, header: "x-real-ip" }],
    [
      "appendsForwardedFor beside proxyProtocol",
      { proxyProtocol: true, appendsForwardedFor: false },
    ],
    ["an empty object", {}],
    ["a protocol without an address", { protocol: "x-forwarded-proto" }],
    ["proxyProtocol: false", { proxyProtocol: false }],
  ])("refuses %s as INVALID_OPTION", (_, reads) => {
    expect(configErrorCode(() => proxy({ name: "x", trust: ["10.0.0.0/8"], reads } as never))).toBe(
      ConfigErrorCode.INVALID_OPTION,
    );
  });

  it.each([["yes"], ["false"], [1], [null]])(
    "refuses allowPort: %j as INVALID_OPTION",
    (allowPort) => {
      expect(
        configErrorCode(() =>
          proxy({
            name: "x",
            trust: ["10.0.0.0/8"],
            reads: { forwardedFor: 1 },
            allowPort,
          } as never),
        ),
      ).toBe(ConfigErrorCode.INVALID_OPTION);
    },
  );

  it("refuses appendsForwardedFor: false beside forwardedFor as CONTRADICTORY_READS", () => {
    expect(
      configErrorCode(() =>
        proxy({
          name: "x",
          trust: ["10.0.0.0/8"],
          reads: { forwardedFor: 1, appendsForwardedFor: false },
        } as never),
      ),
    ).toBe(ConfigErrorCode.CONTRADICTORY_READS);
  });

  it("refuses x-forwarded-for read as a single header", () => {
    expect(
      configErrorCode(() =>
        proxy({ name: "x", trust: ["10.0.0.0/8"], reads: { header: "x-forwarded-for" } }),
      ),
    ).toBe(ConfigErrorCode.FORWARDED_FOR_AS_SINGLE_HEADER);
  });

  it("refuses trust outside the grammar, a missing one and null included", () => {
    expect(configErrorCode(() => proxy({ name: "x", reads: { forwardedFor: 1 } } as never))).toBe(
      ConfigErrorCode.INVALID_TRUST,
    );
    expect(
      configErrorCode(() => proxy({ name: "x", trust: null, reads: { forwardedFor: 1 } } as never)),
    ).toBe(ConfigErrorCode.INVALID_TRUST);
  });
});
