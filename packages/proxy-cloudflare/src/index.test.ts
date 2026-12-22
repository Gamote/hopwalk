import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";
import {
  type AnyProxy,
  ConfigErrorCode,
  ConnectionKind,
  credential,
  Hopwalk,
  type HopwalkInput,
  type HopwalkWarning,
  ipRanges,
  proxy,
  WarningCode,
} from "hopwalk";
import { describe, expect, it, vi } from "vitest";
import { cloudflare, PseudoIpv4 } from "./index.js";

const loadBalancer = proxy({
  name: "load-balancer",
  trust: ipRanges(["10.10.0.0/16"], { exclusive: "the firewall lets only the load balancer in" }),
  reads: { forwardedFor: 1 },
});
const EDGE = "172.68.4.9";
const VISITOR = "203.0.113.7";
const WORKER = "2a06:98c0:3600::103";

/** Each header's value, or its values when it comes in several lines. */
type HeaderLines = Readonly<Record<string, string | readonly string[]>>;

interface TestRequest {
  readonly connection: HopwalkInput["connection"];
  readonly headers: HeaderLines;
}

const tcp = (address: string) => ({ kind: ConnectionKind.TCP, address }) as const;

/** A request through Cloudflare and the load balancer; `headers` adds to or replaces Cloudflare's. */
function viaCloudflare(headers: HeaderLines = {}, appended = VISITOR): TestRequest {
  return {
    connection: tcp("10.10.3.21"),
    headers: {
      "x-forwarded-for": `198.51.100.66, ${appended}, ${EDGE}`,
      "cf-connecting-ip": VISITOR,
      ...headers,
    },
  };
}

function through(
  cloudflareProxy: ReturnType<typeof cloudflare>,
  { connection, headers }: TestRequest,
) {
  const lines = Object.entries(headers).flatMap(([name, value]) =>
    [value].flat().map((line): [string, string] => [name, line]),
  );
  const result = new Hopwalk({ proxies: [loadBalancer, cloudflareProxy] }).resolve({
    connection,
    headers: new Headers(lines),
  });
  return {
    client: result.client,
    stoppedAt: result.stoppedAt,
    fullyTrusted: result.fullyTrusted,
    codes: result.anomalies.map((anomaly): string => anomaly.code),
    view: result.at("cloudflare").view,
  };
}

const configError = (code: string) => expect.objectContaining({ name: "HopwalkConfigError", code });

describe("cloudflare with Cloudflare's defaults", () => {
  const cloudflareProxy = cloudflare({ trust: cloudflareRanges });

  it("reports CF-Connecting-IP, weak on the shared ranges, with its view", () => {
    const result = through(cloudflareProxy, viaCloudflare());
    expect(result.client).toEqual({
      ip: VISITOR,
      version: 4,
      via: "cloudflare",
      assurance: "WEAK",
      infrastructure: false,
    });
    expect(result.codes).toEqual([]);
    expect(result.view).toEqual({
      reported: VISITOR,
      connectingIp: VISITOR,
      appendedForwardedFor: VISITOR,
    });
    expect(result.fullyTrusted).toBe(true);
  });

  it("gives a canonical IPv6 visitor", () => {
    const result = through(
      cloudflareProxy,
      viaCloudflare({ "cf-connecting-ip": "2001:DB8:0:0::7" }, "2001:db8::7"),
    );
    expect(result.client?.ip).toBe("2001:db8::7");
    expect(result.codes).toEqual([]);
  });

  it("does not read CF-Connecting-IPv6, CF-Pseudo-IPv4 or True-Client-IP, and raises UNEXPECTED_CLOUDFLARE_HEADER", () => {
    for (const header of ["cf-connecting-ipv6", "cf-pseudo-ipv4", "true-client-ip"]) {
      const result = through(cloudflareProxy, viaCloudflare({ [header]: "198.51.100.200" }));
      expect(result.client?.ip).toBe(VISITOR);
      expect(result.codes).toEqual(["UNEXPECTED_CLOUDFLARE_HEADER"]);
    }
    const classE = "240.16.0.9";
    const pseudoConnecting = through(
      cloudflareProxy,
      viaCloudflare({ "cf-connecting-ip": classE, "cf-connecting-ipv6": "2001:db8::7" }, classE),
    );
    expect(pseudoConnecting.client).toBeUndefined();
    expect(pseudoConnecting.codes).toEqual(["UNEXPECTED_CLOUDFLARE_HEADER", "REPORT_INVALID"]);
    const pseudoHeader = through(cloudflareProxy, viaCloudflare({ "cf-pseudo-ipv4": classE }));
    expect(pseudoHeader.codes).toEqual(["UNEXPECTED_CLOUDFLARE_HEADER"]);
    expect(pseudoHeader.view).not.toHaveProperty("pseudoIpv4");
  });

  it("leaves no caller on two CF-Connecting-IP lines: DUPLICATE_HEADER, REPORT_INVALID", () => {
    const result = through(
      cloudflareProxy,
      viaCloudflare({ "cf-connecting-ip": [VISITOR, "198.51.100.9"] }),
    );
    expect(result.client).toBeUndefined();
    expect(result.stoppedAt).toEqual({ proxy: "cloudflare", reason: "REPORT_INVALID" });
    expect(result.codes).toEqual(["DUPLICATE_HEADER", "REPORT_INVALID"]);
    expect(result.view).toBeUndefined();
  });

  it("never falls back to another header when CF-Connecting-IP is missing", () => {
    const { "cf-connecting-ip": _, ...rest } = viaCloudflare().headers;
    const result = through(cloudflareProxy, {
      connection: tcp("10.10.3.21"),
      headers: { ...rest, "true-client-ip": VISITOR },
    });
    expect(result.client).toBeUndefined();
    expect(result.stoppedAt).toEqual({ proxy: "cloudflare", reason: "REPORT_MISSING" });
  });

  it("refuses a private CF-Connecting-IP: it is an edge", () => {
    expect(
      through(cloudflareProxy, viaCloudflare({ "cf-connecting-ip": "10.1.2.3" }, "10.1.2.3"))
        .stoppedAt?.reason,
    ).toBe("REPORT_INVALID");
  });

  it("cross-checks the entry Cloudflare appended; a different or absent one raises CLOUDFLARE_HEADERS_DISAGREE and the report stands", () => {
    const different = through(cloudflareProxy, viaCloudflare({}, "198.51.100.200"));
    expect(different.client?.ip).toBe(VISITOR);
    expect(different.codes).toEqual(["CLOUDFLARE_HEADERS_DISAGREE"]);
    const absent = through(cloudflareProxy, {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": EDGE, "cf-connecting-ip": VISITOR },
    });
    expect(absent.client?.ip).toBe(VISITOR);
    expect(absent.codes).toEqual(["CLOUDFLARE_HEADERS_DISAGREE"]);
    expect(absent.view).toEqual({ reported: VISITOR, connectingIp: VISITOR });
  });

  it("is a failed check at a required proxy when an edge is missing from the bundled list", () => {
    const result = through(cloudflareProxy, {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": `${VISITOR}, 198.18.0.9`, "cf-connecting-ip": VISITOR },
    });
    expect(result.client).toEqual({
      ip: "198.18.0.9",
      version: 4,
      via: "load-balancer",
      assurance: "STRONG",
      infrastructure: false,
    });
    expect(result.codes).toEqual(["REQUIRED_PROXY_NOT_TRUSTED"]);
  });
});

describe("Pseudo IPv4", () => {
  it("Add Header: reports CF-Connecting-IP and shows a Class E CF-Pseudo-IPv4 in the view", () => {
    const cloudflareProxy = cloudflare({
      trust: cloudflareRanges,
      zone: { pseudoIpv4: PseudoIpv4.ADD_HEADER },
    });
    const result = through(cloudflareProxy, viaCloudflare({ "cf-pseudo-ipv4": "240.1.2.3" }));
    expect(result.client?.ip).toBe(VISITOR);
    expect(result.codes).toEqual([]);
    expect(result.view).toMatchObject({ pseudoIpv4: "240.1.2.3" });
  });

  it("Add Header: a CF-Pseudo-IPv4 outside Class E, or a CF-Connecting-IPv6, is unexpected and not shown", () => {
    const cloudflareProxy = cloudflare({
      trust: cloudflareRanges,
      zone: { pseudoIpv4: PseudoIpv4.ADD_HEADER },
    });
    const outside = through(cloudflareProxy, viaCloudflare({ "cf-pseudo-ipv4": "198.51.100.1" }));
    expect(outside.codes).toEqual(["UNEXPECTED_CLOUDFLARE_HEADER"]);
    expect(outside.view).not.toHaveProperty("pseudoIpv4");
    expect(
      through(cloudflareProxy, viaCloudflare({ "cf-connecting-ipv6": "2001:db8::7" })).codes,
    ).toEqual(["UNEXPECTED_CLOUDFLARE_HEADER"]);
  });

  describe("Overwrite Headers", () => {
    const cloudflareProxy = cloudflare({
      trust: cloudflareRanges,
      zone: { pseudoIpv4: PseudoIpv4.OVERWRITE_HEADERS },
    });
    const pseudo = "240.16.0.9";

    it("reports CF-Connecting-IPv6 when CF-Connecting-IP is Class E, and the view holds the pseudo address apart", () => {
      const result = through(
        cloudflareProxy,
        viaCloudflare({ "cf-connecting-ip": pseudo, "cf-connecting-ipv6": "2001:db8::7" }, pseudo),
      );
      expect(result.client).toMatchObject({ ip: "2001:db8::7", via: "cloudflare" });
      expect(result.codes).toEqual([]);
      expect(result.view).toEqual({
        reported: "2001:db8::7",
        connectingIpv6: "2001:db8::7",
        pseudoIpv4: pseudo,
      });
    });

    it("refuses an IPv4 CF-Connecting-IPv6 as REPORT_INVALID, and a missing one as REPORT_MISSING", () => {
      const ipv4 = through(
        cloudflareProxy,
        viaCloudflare({ "cf-connecting-ip": pseudo, "cf-connecting-ipv6": "203.0.113.9" }, pseudo),
      );
      expect(ipv4.stoppedAt?.reason).toBe("REPORT_INVALID");
      expect(ipv4.codes).toEqual(["REPORT_INVALID"]);
      expect(
        through(cloudflareProxy, viaCloudflare({ "cf-connecting-ip": pseudo }, pseudo)).stoppedAt
          ?.reason,
      ).toBe("REPORT_MISSING");
    });

    it("reads a real CF-Connecting-IP and leaves a CF-Connecting-IPv6 beside it unread, unexpected", () => {
      const result = through(
        cloudflareProxy,
        viaCloudflare({ "cf-connecting-ipv6": "2001:db8::7" }),
      );
      expect(result.client?.ip).toBe(VISITOR);
      expect(result.codes).toEqual(["UNEXPECTED_CLOUDFLARE_HEADER"]);
      expect(result.view).toEqual({
        reported: VISITOR,
        connectingIp: VISITOR,
        appendedForwardedFor: VISITOR,
      });
    });

    it("compares a Class E appended entry with a Class E CF-Connecting-IP", () => {
      const agrees = through(
        cloudflareProxy,
        viaCloudflare({ "cf-connecting-ip": pseudo, "cf-connecting-ipv6": "2001:db8::7" }, pseudo),
      );
      expect(agrees.codes).toEqual([]);
      const differs = through(
        cloudflareProxy,
        viaCloudflare(
          { "cf-connecting-ip": pseudo, "cf-connecting-ipv6": "2001:db8::7" },
          "240.16.0.10",
        ),
      );
      expect(differs.codes).toEqual(["CLOUDFLARE_HEADERS_DISAGREE"]);
    });
  });
});

describe("True-Client-IP", () => {
  it("is compared with CF-Connecting-IP when the zone adds it; a difference raises CLOUDFLARE_HEADERS_DISAGREE and the report stands", () => {
    const cloudflareProxy = cloudflare({ trust: cloudflareRanges, zone: { trueClientIp: true } });
    const same = through(cloudflareProxy, viaCloudflare({ "true-client-ip": VISITOR }));
    expect(same.codes).toEqual([]);
    expect(same.view).toMatchObject({ trueClientIp: VISITOR });
    const different = through(
      cloudflareProxy,
      viaCloudflare({ "true-client-ip": "198.51.100.200" }),
    );
    expect(different.client?.ip).toBe(VISITOR);
    expect(different.codes).toEqual(["CLOUDFLARE_HEADERS_DISAGREE"]);
    expect(through(cloudflareProxy, viaCloudflare()).codes).toEqual([
      "CLOUDFLARE_HEADERS_DISAGREE",
    ]);
    const { "cf-connecting-ip": _, ...withoutConnecting } = viaCloudflare({
      "true-client-ip": VISITOR,
    }).headers;
    expect(
      through(cloudflareProxy, { connection: tcp("10.10.3.21"), headers: withoutConnecting }).codes,
    ).toEqual(["REPORT_MISSING"]);
  });
});

describe("Remove visitor IP headers", () => {
  const cloudflareProxy = cloudflare({
    trust: cloudflareRanges,
    zone: { removeVisitorIpHeaders: true },
  });

  it("reports the entry Cloudflare appended, without a cross-check", () => {
    const { "cf-connecting-ip": _, ...headers } = viaCloudflare().headers;
    const result = through(cloudflareProxy, { connection: tcp("10.10.3.21"), headers });
    expect(result.client).toMatchObject({ ip: VISITOR, via: "cloudflare" });
    expect(result.codes).toEqual([]);
    expect(result.view).toEqual({
      reported: VISITOR,
      appendedForwardedFor: VISITOR,
    });
  });

  it("raises UNEXPECTED_CLOUDFLARE_HEADER for a CF-Connecting-IP, which it does not read", () => {
    const result = through(
      cloudflareProxy,
      viaCloudflare({ "cf-connecting-ip": "198.51.100.200" }),
    );
    expect(result.client?.ip).toBe(VISITOR);
    expect(result.codes).toEqual(["UNEXPECTED_CLOUDFLARE_HEADER"]);
  });
});

describe("Workers", () => {
  const cloudflareProxy = cloudflare({ trust: cloudflareRanges, workerZones: ["Example.com"] });

  it("tags another zone's Worker as infrastructure, with CLOUDFLARE_WORKER and FOREIGN_WORKER", () => {
    const result = through(
      cloudflare({ trust: cloudflareRanges }),
      viaCloudflare({ "cf-connecting-ip": WORKER, "cf-worker": "other.example" }, "198.51.100.200"),
    );
    expect(result.client).toEqual({
      ip: WORKER,
      version: 6,
      via: "cloudflare",
      assurance: "WEAK",
      infrastructure: true,
    });
    expect(result.codes.sort()).toEqual(["CLOUDFLARE_WORKER", "FOREIGN_WORKER"]);
    expect(result.fullyTrusted).toBe(false);
    expect(result.view).toMatchObject({ worker: "other.example" });
  });

  it("tests the report for the Worker address, whichever header gave it", () => {
    const removing = cloudflare({
      trust: cloudflareRanges,
      zone: { removeVisitorIpHeaders: true },
    });
    const result = through(removing, {
      connection: tcp("10.10.3.21"),
      headers: { "x-forwarded-for": `${WORKER}, ${EDGE}` },
    });
    expect(result.client).toMatchObject({ ip: WORKER, infrastructure: true });
    expect(result.codes).toEqual(["CLOUDFLARE_WORKER"]);
  });

  it("accepts a Worker of a listed zone, without regard to case", () => {
    const result = through(cloudflareProxy, viaCloudflare({ "cf-worker": "EXAMPLE.com" }));
    expect(result.codes).toEqual([]);
    expect(result.view).toMatchObject({ worker: "example.com" });
  });

  it("keeps a visitor who sends CF-Worker visible, but never fully trusted", () => {
    const result = through(
      cloudflare({ trust: cloudflareRanges }),
      viaCloudflare({ "cf-worker": "example.com" }),
    );
    expect(result.client).toMatchObject({ ip: VISITOR, infrastructure: false });
    expect(result.codes).toEqual(["FOREIGN_WORKER"]);
    expect(result.fullyTrusted).toBe(false);
  });

  it.each([
    ["two lines", ["example.com", "example.com"]],
    ["an invalid host name", "exa mple.com"],
    ["an empty value", ""],
  ])("refuses a CF-Worker of %s as FOREIGN_WORKER, and leaves it out of the view", (_, worker) => {
    const result = through(cloudflareProxy, viaCloudflare({ "cf-worker": worker }));
    expect(result.codes).toEqual(["FOREIGN_WORKER"]);
    expect(result.view).not.toHaveProperty("worker");
  });

  it("takes a forged CF-Connecting-IP from a Worker sent straight to the load balancer: never fully trusted with CF-Worker", () => {
    const forged = {
      connection: tcp("10.10.3.21"),
      headers: {
        "x-forwarded-for": EDGE,
        "cf-connecting-ip": "198.51.100.200",
        "cf-worker": "attacker.example",
      },
    };
    const result = through(cloudflare({ trust: cloudflareRanges }), forged);
    expect(result.client).toMatchObject({ ip: "198.51.100.200", assurance: "WEAK" });
    expect(result.codes).toContain("FOREIGN_WORKER");
    expect(result.fullyTrusted).toBe(false);
    const { "cf-worker": _, ...withoutWorker } = forged.headers;
    expect(
      through(cloudflare({ trust: cloudflareRanges }), { ...forged, headers: withoutWorker })
        .fullyTrusted,
    ).toBe(true);
  });
});

describe("the protocol", () => {
  const cdn = cloudflare({ trust: cloudflareRanges });
  const alb = proxy({
    name: "load-balancer",
    trust: ["10.10.0.0/16"],
    reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
  });
  const onLambda = (address: string) => ({
    kind: ConnectionKind.PLATFORM,
    name: "aws-lambda",
    address,
  });
  const visitor = (scheme: string) => `{"scheme":"${scheme}"}`;
  /** The protocol of a visitor who came through Cloudflare, and what a warning says about it. */
  function protocolOf(
    proxies: readonly AnyProxy[],
    connection: HopwalkInput["connection"],
    headers: Record<string, string>,
  ) {
    const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
    const appended = proxies.length > 1 ? `${VISITOR}, ${EDGE}` : VISITOR;
    const { client, protocol } = new Hopwalk({ proxies, onWarning }).resolve({
      connection,
      headers: new Headers({
        "x-forwarded-for": appended,
        "cf-connecting-ip": VISITOR,
        ...headers,
      }),
    });
    const warnings = onWarning.mock.calls
      .filter(([{ code }]) => code === WarningCode.PROTOCOL_MISSING)
      .map(([{ message }]) => /but (.*?), so/.exec(message)?.[1]);
    return [client?.ip, protocol, ...warnings];
  }
  const direct = tcp(EDGE);
  const behind = tcp("10.10.3.21");

  it.each<
    [string, readonly AnyProxy[], HopwalkInput["connection"], Record<string, string>, string]
  >([
    [
      "alone",
      [cdn],
      direct,
      { "x-forwarded-proto": "https", "cf-visitor": visitor("http") },
      "https",
    ],
    ["alone, over http", [cdn], direct, { "x-forwarded-proto": "http" }, "http"],
    [
      "in front of a load balancer that it calls over http",
      [alb, cdn],
      behind,
      { "x-forwarded-proto": "http", "cf-visitor": visitor("https") },
      "https",
    ],
    [
      "in front of a load balancer that it calls over https",
      [alb, cdn],
      behind,
      { "x-forwarded-proto": "https", "cf-visitor": visitor("http") },
      "http",
    ],
    [
      "in front of a load balancer, with spaces as on Cloudflare's page",
      [alb, cdn],
      behind,
      { "x-forwarded-proto": "http", "cf-visitor": '{ "scheme":"https"}' },
      "https",
    ],
    [
      "in front of AWS Lambda, where AWS stands in between",
      [cdn],
      onLambda(EDGE),
      { "x-forwarded-proto": "https", "cf-visitor": visitor("http") },
      "http",
    ],
  ])("is the visitor's when Cloudflare stands %s", (_, proxies, connection, headers, expected) => {
    expect(protocolOf(proxies, connection, headers)).toEqual([VISITOR, expected]);
  });

  it.each<
    [string, readonly AnyProxy[], HopwalkInput["connection"], Record<string, string>, string]
  >([
    ["no header", [cdn], direct, {}, "x-forwarded-proto didn't come"],
    [
      "only the load balancer's header",
      [alb, cdn],
      behind,
      { "x-forwarded-proto": "https" },
      "cf-visitor didn't come",
    ],
    ...[
      '"https"',
      "https",
      visitor("ftp"),
      '{"scheme":"https","scheme":"http"}',
      "{",
      `x${visitor("https")}`,
      `${visitor("https")}x`,
    ].map(
      (
        text,
      ): [
        string,
        readonly AnyProxy[],
        HopwalkInput["connection"],
        Record<string, string>,
        string,
      ] => [
        `a CF-Visitor of ${text}`,
        [alb, cdn],
        behind,
        { "cf-visitor": text },
        "cf-visitor says neither",
      ],
    ),
  ])("is undefined with a warning for %s", (_, proxies, connection, headers, cause) => {
    expect(protocolOf(proxies, connection, headers)).toEqual([VISITOR, undefined, cause]);
  });
});

describe("trust", () => {
  it("is required: missing or null is refused, with no default list", () => {
    expect(() => cloudflare({} as never)).toThrow(configError(ConfigErrorCode.INVALID_TRUST));
    expect(() => cloudflare({ trust: null as never })).toThrow(
      configError(ConfigErrorCode.INVALID_TRUST),
    );
  });

  it("is what the app passes: a credential alone checks no Cloudflare range", () => {
    const cloudflareProxy = cloudflare({
      trust: credential(
        "origin-pull",
        (input) => input.headers.get("x-client-cert-verified") === "SUCCESS",
      ),
    });
    const result = through(cloudflareProxy, {
      connection: tcp("10.10.3.21"),
      headers: {
        "x-forwarded-for": `${VISITOR}, 198.18.0.9`,
        "cf-connecting-ip": VISITOR,
        "x-client-cert-verified": "SUCCESS",
      },
    });
    expect(result.client).toMatchObject({ ip: VISITOR, via: "cloudflare", assurance: "STRONG" });
  });

  it("reaches strong with the ranges and a dedicated origin-pull certificate", () => {
    const cloudflareProxy = cloudflare({
      trust: [
        ipRanges(cloudflareRanges),
        credential(
          "origin-pull",
          (input) => input.headers.get("x-client-cert-verified") === "SUCCESS",
        ),
      ],
    });
    expect(
      through(cloudflareProxy, viaCloudflare({ "x-client-cert-verified": "SUCCESS" })).client,
    ).toMatchObject({ ip: "203.0.113.7", assurance: "STRONG" });
    expect(through(cloudflareProxy, viaCloudflare()).stoppedAt).toEqual({
      proxy: "cloudflare",
      reason: "NOT_TRUSTED",
    });
  });

  it("is named cloudflare by default and takes a name", () => {
    expect(
      through(cloudflare({ trust: cloudflareRanges, name: "cf-zone-b" }), viaCloudflare()).client
        ?.via,
    ).toBe("cf-zone-b");
  });
});

describe("zone settings and workerZones are checked when the proxy is made", () => {
  it.each([
    [
      "True-Client-IP with Remove visitor IP headers",
      { trueClientIp: true, removeVisitorIpHeaders: true },
      ConfigErrorCode.CONTRADICTORY_READS,
    ],
    [
      "Overwrite Headers with Remove visitor IP headers",
      { pseudoIpv4: PseudoIpv4.OVERWRITE_HEADERS, removeVisitorIpHeaders: true },
      ConfigErrorCode.CONTRADICTORY_READS,
    ],
    ["an unknown Pseudo IPv4 setting", { pseudoIpv4: "overwrite" }, ConfigErrorCode.INVALID_OPTION],
    ["a setting that is not a boolean", { trueClientIp: "yes" }, ConfigErrorCode.INVALID_OPTION],
    [
      "Remove visitor IP headers that is not a boolean",
      { removeVisitorIpHeaders: "yes" },
      ConfigErrorCode.INVALID_OPTION,
    ],
    ["a zone that is null", null, ConfigErrorCode.INVALID_OPTION],
    ["a zone that is a setting's name", "OVERWRITE_HEADERS", ConfigErrorCode.INVALID_OPTION],
  ])("refuses %s", (_, zone, code) => {
    expect(() => cloudflare({ trust: cloudflareRanges, zone: zone as never })).toThrow(
      configError(code),
    );
  });

  it("refuses a worker zone that is not a host name", () => {
    expect(() =>
      cloudflare({ trust: cloudflareRanges, workerZones: ["https://example.com"] }),
    ).toThrow(configError(ConfigErrorCode.INVALID_NAME));
    expect(() => cloudflare({ trust: cloudflareRanges, workerZones: ["example.com."] })).toThrow(
      configError(ConfigErrorCode.INVALID_NAME),
    );
    expect(() =>
      cloudflare({ trust: cloudflareRanges, workerZones: [undefined as never] }),
    ).toThrow(configError(ConfigErrorCode.INVALID_NAME));
  });

  it("accepts a worker zone with a one-character label", () => {
    expect(() => cloudflare({ trust: cloudflareRanges, workerZones: ["x.com"] })).not.toThrow();
  });
});
