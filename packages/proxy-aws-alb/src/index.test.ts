import {
  ConfigErrorCode,
  ConnectionKind,
  Hopwalk,
  HopwalkConfigError,
  ipRanges,
  proxy,
} from "hopwalk";
import { describe, expect, it } from "vitest";
import { awsAlb } from "./index.js";

const LB = ipRanges(["10.10.0.0/16"], {
  exclusive: "the task security group admits only the load balancer",
});

function through(alb: ReturnType<typeof awsAlb>, headers: Record<string, string>) {
  return new Hopwalk({ proxies: [alb] }).resolve({
    connection: { kind: ConnectionKind.TCP, address: "10.10.3.21" },
    headers: new Headers(headers),
  });
}

describe("awsAlb", () => {
  it("reads the one entry the load balancer appended", () => {
    const { client } = through(awsAlb({ trust: LB }), {
      "x-forwarded-for": "198.51.100.66, 203.0.113.7",
    });
    expect(client).toEqual({
      ip: "203.0.113.7",
      version: 4,
      via: "aws-alb",
      assurance: "STRONG",
      infrastructure: false,
    });
  });

  it("says whether the visitor used http or https", () => {
    const headers = { "x-forwarded-for": "203.0.113.7" };
    const protocols = ["https", "http"].map(
      (protocol) =>
        through(awsAlb({ trust: LB }), { ...headers, "x-forwarded-proto": protocol }).protocol,
    );
    expect(protocols).toEqual(["https", "http"]);
  });

  it("adds no entry to Forwarded, so the one of a proxy in front of it counts", () => {
    const haproxy = proxy({ name: "haproxy", trust: ["10.20.0.9"], reads: { forwarded: 1 } });
    const { client } = new Hopwalk({ proxies: [awsAlb({ trust: LB }), haproxy] }).resolve({
      connection: { kind: ConnectionKind.TCP, address: "10.10.3.21" },
      headers: new Headers({ "x-forwarded-for": "10.20.0.9", forwarded: "for=203.0.113.7" }),
    });
    expect(client).toMatchObject({ ip: "203.0.113.7", via: "haproxy" });
  });

  it("takes the appended client port when declared", () => {
    const headers = { "x-forwarded-for": "203.0.113.7:51234" };
    expect(through(awsAlb({ trust: LB }), headers).stoppedAt?.reason).toBe("REPORT_INVALID");
    expect(through(awsAlb({ trust: LB, allowPort: true }), headers).client?.ip).toBe("203.0.113.7");
  });

  it("refuses an allowPort that is not a boolean, such as a text from the environment", () => {
    expect(() => awsAlb({ trust: LB, allowPort: "true" as never })).toThrow(
      expect.objectContaining({ code: ConfigErrorCode.INVALID_OPTION }),
    );
  });

  it("gives a health check's node as infrastructure when it is the first proxy", () => {
    const result = through(awsAlb({ trust: LB }), { "user-agent": "ELB-HealthChecker/2.0" });
    expect(result.client).toMatchObject({ ip: "10.10.3.21", infrastructure: true });
    expect(result.anomalies.map((anomaly) => anomaly.code)).toEqual(["STARTED_AT_PROXY"]);
  });

  it("is named aws-alb by default and takes a name", () => {
    const headers = { "x-forwarded-for": "203.0.113.7" };
    expect(through(awsAlb({ trust: LB }), headers).client?.via).toBe("aws-alb");
    expect(through(awsAlb({ trust: LB, name: "alb" }), headers).client?.via).toBe("alb");
  });

  it("refuses a private report as an edge and accepts one as an internal edge", () => {
    const headers = { "x-forwarded-for": "10.200.0.4" };
    expect(through(awsAlb({ trust: LB, edge: true }), headers).stoppedAt?.reason).toBe(
      "REPORT_INVALID",
    );
    expect(through(awsAlb({ trust: LB, edge: { allowPrivate: true } }), headers).client?.ip).toBe(
      "10.200.0.4",
    );
  });

  it("goes on through several of them that repeat, and stops at the first without it", () => {
    const trust = ["10.10.0.0/16"];
    const headers = { "x-forwarded-for": "192.0.2.1, 203.0.113.7, 10.10.0.8, 10.10.0.9" };
    expect(through(awsAlb({ trust, repeats: true }), headers).client).toMatchObject({
      ip: "203.0.113.7",
      assurance: "WEAK",
    });
    expect(through(awsAlb({ trust }), headers).client?.ip).toBe("10.10.0.9");
  });

  it("needs a trust", () => {
    const withoutTrust = () => awsAlb({} as never);
    expect(withoutTrust).toThrow(HopwalkConfigError);
    expect(withoutTrust).toThrow(expect.objectContaining({ code: ConfigErrorCode.INVALID_TRUST }));
  });
});
