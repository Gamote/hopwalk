import { expectTypeOf, test } from "vitest";
import {
  AnomalyClass,
  type AnyProxyExtra,
  credential,
  defineProxy,
  type ExtraOfProxy,
  exclusiveConnection,
  type HopwalkInput,
  type IpRanges,
  ipRanges,
  type ProxyOf,
} from "./index.js";

type ViewsOfProxy<H> = H extends ProxyOf<infer V, never, AnyProxyExtra> ? V : never;

const gatewayRanges = ipRanges(["10.20.0.0/16"]);
const ranges2 = ipRanges(["10.0.0.0/8"]);
const lb = ipRanges(["10.10.0.0/16"]);
const token = (input: HopwalkInput) => input.headers.get("x-token") === "s";
const gw = { name: "gw", reads: { headers: ["x-gw"] } } as const;
declare const azureFrontDoorRanges: IpRanges;
declare const profileId: string;

test("the README's example, every member of the three contexts, and a trust declaration compile", () => {
  defineProxy({
    name: "corporate-gateway",
    reads: { headers: ["x-gateway-client"] },
    anomalies: { "gateway-port-mismatch": AnomalyClass.SUSPICIOUS },
    reasons: ["outside-gateway"],
    credentials: [],
    healthCheck: { userAgent: "GatewayProbe/1.0" },
    edge: true,
    required: true,
    trust: (at) => at.inRanges(gatewayRanges) ?? at.reject("outside-gateway"),
    read: (at) => at.header("x-gateway-client"),
    view: (at) => ({ reported: at.report }),
  });

  const everything = defineProxy({
    name: "everything",
    reads: {
      headers: ["x-edge-client", "x-edge-alt"],
      forwardedFor: 1,
      values: ["x-edge-port"],
      proxyProtocol: true,
    },
    anomalies: {
      "edge-port-mismatch": AnomalyClass.SUSPICIOUS,
      "edge-signature-stale": AnomalyClass.INTEGRITY,
    },
    reasons: ["outside-edge", "edge-said-nothing"],
    credentials: ["edge-signature", "edge-socket-token"],
    edge: { allowPrivate: true },
    required: (input) => input.headers.get("host") === "edge.example.com",
    trust: (at) => {
      if (at.connection.kind === "UNIX_SOCKET") {
        return at.all(
          at.exclusiveConnection(),
          at.credential(
            "edge-socket-token",
            (input) => input.headers.get("x-socket-token") === "s",
          ),
        );
      }
      if (at.address === undefined) return at.reject("NOT_TRUSTED");
      if (!at.isFirst) at.anomaly("edge-port-mismatch");
      return (
        at.treatAsStrong(
          "the edge signs every request",
          at.all(
            at.inRanges(ipRanges(["198.51.100.0/24"])),
            at.credential(
              "edge-signature",
              (input) => input.headers.get("x-edge-signature") === "s",
            ),
          ),
        ) ?? at.reject("outside-edge")
      );
    },
    read: (at) => {
      if (at.value("x-edge-port") === undefined) at.anomaly("edge-port-mismatch");
      if (at.value("x-edge-port") === "0") at.notFullyTrusted("edge-signature-stale");
      const alt = at.parsed("x-edge-alt");
      const appended = at.parsedForwardedFor(1);
      if (at.value("x-edge-client") === "") return at.stop("edge-said-nothing");
      const client = at.header("x-edge-client", { allowPort: false });
      if (client.address !== undefined && client.address === alt) return at.infrastructure(client);
      if (appended === undefined) return at.proxySource();
      return at.value("x-edge-port") ? at.forwardedFor(1, { allowPort: true }) : client;
    },
    protocol: (at) => {
      expectTypeOf(at.isFirst).toEqualTypeOf<boolean>();
      return at.isFirst && at.connection.kind === "TCP" ? at.value("x-edge-port") : undefined;
    },
    view: (at) => ({
      reported: at.report,
      alt: at.parsed("x-edge-alt"),
      port: at.value("x-edge-port"),
      passed: at.passedForwardedFor(),
    }),
  });
  expectTypeOf<ExtraOfProxy<typeof everything>["credentials"]>().toEqualTypeOf<
    "everything.edge-signature" | "everything.edge-socket-token"
  >();
  expectTypeOf<ViewsOfProxy<typeof everything>["everything"]["reported"]>().toEqualTypeOf<string>();

  // A proxy trusted the way the presets are, with a trust declaration.
  const trustedByDeclaration = defineProxy({
    name: "declared",
    reads: { headers: ["x-declared"] },
    trust: [ranges2, credential("signature", token)],
    treatAsStrong: "only the edge holds the signing key",
    read: (at) => at.header("x-declared"),
  });
  expectTypeOf<
    ExtraOfProxy<typeof trustedByDeclaration>["credentials"]
  >().toEqualTypeOf<"declared.signature">();

  // The README's worked example: Azure Front Door on shared ranges, the profile tested in read.
  defineProxy({
    name: "azure-front-door",
    reads: { forwardedFor: 1, values: ["x-azure-fdid"] },
    reasons: ["other-front-door-profile"],
    edge: true,
    trust: azureFrontDoorRanges,
    read: (at) =>
      at.value("x-azure-fdid") === profileId
        ? at.forwardedFor(1)
        : at.stop("other-front-door-profile"),
  });
});

test("a check is the context's: no trust, no hand-made result, no header text", () => {
  // @ts-expect-error no trust
  defineProxy({ name: "x", reads: { headers: ["x-a"] }, read: (at) => at.header("x-a") });
  defineProxy({
    name: "x",
    reads: { headers: ["x-a"] },
    // @ts-expect-error treatAsStrong goes with a trust list; a trust function declares it with at.treatAsStrong
    trust: (at) => at.inRanges(lb),
    treatAsStrong: "because",
    read: (at) => at.header("x-a"),
  });
  defineProxy({
    ...gw,
    trust: (at) => at.inRanges(ranges2),
    read: (at) => {
      // @ts-expect-error at.report takes the address itself, not a promise of it
      at.report(Promise.resolve("203.0.113.7"));
      return at.report(at.value("x-gw"));
    },
  });
  defineProxy({
    name: "x",
    reads: { forwardedFor: 1 },
    // @ts-expect-error only a proxy with a trust list repeats, since hopwalk has to know its ranges
    trust: (at) => at.inRanges(lb),
    repeats: true,
    read: (at) => at.forwardedFor(1),
  });
  defineProxy({
    ...gw,
    // @ts-expect-error a hand-made check result
    trust: () => ({ passed: true }),
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    // @ts-expect-error a boolean is not a check
    trust: () => true,
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    // @ts-expect-error the same mistake: TypeScript 7 also fails the overload on this line
    trust: (at) => at.inRanges(ranges2),
    // @ts-expect-error a string is not a report
    read: () => "203.0.113.7",
  });
  defineProxy({
    ...gw,
    trust: (at) => at.inRanges(ranges2),
    // @ts-expect-error a check is not a report
    read: (at) => at.inRanges(ranges2),
  });
  defineProxy({
    ...gw,
    trust: (at) => at.inRanges(ranges2),
    // @ts-expect-error a rejection belongs to the check
    read: (at) => at.reject("NOT_TRUSTED"),
  });
  defineProxy({
    ...gw,
    // @ts-expect-error a check reads no header: a value an outsider can send never decides a check
    trust: (at) => at.header("x-gw"),
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    name: "gw",
    reads: { headers: ["x-gw"], values: ["user-agent"] },
    // @ts-expect-error a check reads no header text either
    trust: (at) => (at.value("user-agent") === "x" ? at.inRanges(ranges2) : undefined),
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    // @ts-expect-error inRanges takes a set, parsed where it is made
    trust: (at) => at.inRanges(["10.0.0.0/8"]),
    read: (at) => at.header("x-gw"),
  });
});

test("a read and a view use only what the definition declares", () => {
  defineProxy({
    ...gw,
    trust: (at) => at.inRanges(ranges2),
    // @ts-expect-error an undeclared header
    read: (at) => at.header("x-other"),
  });
  defineProxy({
    ...gw,
    trust: (at) => at.inRanges(ranges2),
    // @ts-expect-error an undeclared value
    read: (at) => (at.value("user-agent") === "x" ? at.header("x-gw") : at.stop("REPORT_MISSING")),
  });
  defineProxy({
    ...gw,
    reasons: ["outside-gw"],
    // @ts-expect-error an undeclared reason
    trust: (at) => at.reject("outside-gateway"),
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    // @ts-expect-error no reasons declared
    trust: (at) => at.reject("outside-gw"),
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    trust: (at) => at.inRanges(ranges2),
    // @ts-expect-error an undeclared stop reason
    read: (at) => at.stop("gw-said-nothing"),
  });
  defineProxy({
    ...gw,
    anomalies: { "gw-mismatch": AnomalyClass.SUSPICIOUS },
    trust: (at) => {
      // @ts-expect-error an unregistered code
      at.anomaly("gw-mismatched");
      return at.inRanges(ranges2);
    },
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    trust: (at) => at.inRanges(ranges2),
    read: (at) => {
      // @ts-expect-error a core code is not a proxy's to raise
      at.anomaly("REPORT_MISSING");
      return at.header("x-gw");
    },
  });
  defineProxy({
    ...gw,
    trust: (at) => at.inRanges(ranges2),
    // @ts-expect-error no positional read declared
    read: (at) => at.forwardedFor(1),
  });
  defineProxy({
    name: "gw",
    reads: { forwardedFor: 1 },
    trust: (at) => at.inRanges(ranges2),
    // @ts-expect-error past the declared entries
    read: (at) => at.forwardedFor(2),
  });
  defineProxy({
    name: "gw",
    reads: { forwardedFor: 1 },
    trust: (at) => at.inRanges(ranges2),
    // @ts-expect-error no PROXY read declared
    read: (at) => at.proxySource(),
  });
  defineProxy({
    ...gw,
    trust: (at) => at.inRanges(ranges2),
    read: (at) => {
      // @ts-expect-error an undeclared header
      at.parsed("x-other");
      return at.header("x-gw");
    },
  });
  defineProxy({
    ...gw,
    trust: (at) => at.inRanges(ranges2),
    read: (at) => at.header("x-gw"),
    // @ts-expect-error an undeclared value
    view: (at) => ({ other: at.value("x-other") }),
  });
  defineProxy({
    ...gw,
    trust: (at) => at.inRanges(ranges2),
    read: (at) => at.header("x-gw"),
    // @ts-expect-error an undeclared value for the protocol
    protocol: (at) => at.value("x-other"),
  });
  defineProxy({
    ...gw,
    // @ts-expect-error the same mistake: TypeScript 7 also fails the overload on this line
    trust: (at) => at.inRanges(ranges2),
    read: (at) => at.header("x-gw"),
    // @ts-expect-error a boolean is not a protocol
    protocol: (at) => at.isFirst,
  });
});

test("the declarations are checked: reasons, codes, classes, credentials and the trust list", () => {
  defineProxy({
    ...gw,
    // @ts-expect-error an empty reason
    trust: (at) => at.treatAsStrong("", at.inRanges(ranges2)),
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    // @ts-expect-error a core code
    anomalies: { REPORT_MISSING: AnomalyClass.SUSPICIOUS },
    // @ts-expect-error the same mistake: TypeScript 7 also fails the overload on this line
    trust: (at) => at.inRanges(ranges2),
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    // @ts-expect-error not a class
    anomalies: { "gw-mismatch": "warning" },
    // @ts-expect-error the same mistake: TypeScript 7 also fails the overload on this line
    trust: (at) => at.inRanges(ranges2),
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    // @ts-expect-error a core stop reason
    reasons: ["STARTED_AT_PROXY"],
    // @ts-expect-error the same mistake: TypeScript 7 also fails the overload on this line
    trust: (at) => at.inRanges(ranges2),
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    // @ts-expect-error all needs at least one part
    trust: (at) => at.all(),
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    trust: (at) => at.inRanges(ranges2),
    read: (at) => {
      // @ts-expect-error not a registered code
      at.notFullyTrusted("gw-unknown");
      return at.header("x-gw");
    },
  });
  defineProxy({
    ...gw,
    anomalies: { "gw-note": AnomalyClass.SUSPICIOUS },
    trust: (at) => at.inRanges(ranges2),
    read: (at) => {
      // @ts-expect-error only an integrity code can make the result not fully trusted
      at.notFullyTrusted("gw-note");
      return at.header("x-gw");
    },
  });
  defineProxy({
    ...gw,
    // @ts-expect-error no credentials declared
    trust: (at) => at.credential("token", token),
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    credentials: ["token"],
    // @ts-expect-error an undeclared credential
    trust: (at) => at.credential("other", token),
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    // @ts-expect-error a credential declared twice
    credentials: ["token", "token"],
    // @ts-expect-error the same mistake: TypeScript 7 also fails the overload on this line
    trust: (at) => at.credential("token", token),
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    // @ts-expect-error appendsForwardedFor can only be false
    reads: { headers: ["x-gw"], appendsForwardedFor: true },
    name: "gw",
    // @ts-expect-error the same mistake: TypeScript 7 also fails the overload on this line
    trust: (at) => at.inRanges(ranges2),
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    credentials: ["gw-token"],
    // @ts-expect-error a promise is never a pass
    trust: (at) => at.credential("gw-token", async () => true),
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    // @ts-expect-error an exclusive connection is never in a list
    trust: [exclusiveConnection("only nginx has access to the socket")],
    read: (at) => at.header("x-gw"),
  });
  defineProxy({
    ...gw,
    // @ts-expect-error a trust list needs a credential
    trust: [ranges2],
    read: (at) => at.header("x-gw"),
  });
});
