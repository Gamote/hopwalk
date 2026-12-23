import type { IncomingMessage } from "node:http";
import { assertType, expectTypeOf, test } from "vitest";
import { type AcmeView, acme, acmeRanges, loadBalancer } from "../test/example-proxies.js";
import {
  type AcceptedClient,
  AnomalyClass,
  AnomalyCode,
  Assurance,
  type ClientAddress,
  Hopwalk,
  ipRanges,
  type NetworkSizes,
  oneOf,
  proxy,
  type StopReason,
} from "./index.js";

// An app's function that needs an accepted address takes what visitor and clientWith give.
declare function allowListed(client: AcceptedClient<string, Assurance>): boolean;

declare const nodeRequest: IncomingMessage;
const headers = new Headers();
const tcpInput = { kind: "TCP", address: "203.0.113.7" } as const;
const albSubnets: readonly string[] = ["10.10.0.0/16"];
const acmeDefault = acme({ trust: acmeRanges });
const fastly = proxy({
  name: "fastly",
  trust: albSubnets,
  reads: { header: "fastly-client-ip" },
});
const hopwalk = new Hopwalk({
  proxies: [
    loadBalancer({
      trust: ipRanges(albSubnets, {
        exclusive: "the task security group admits only the load balancer",
      }),
    }),
    acmeDefault,
  ],
});
const who = hopwalk.resolve({ connection: tcpInput, headers });
const who0 = new Hopwalk().resolve({
  connection: { kind: "TCP", address: "203.0.113.7" },
  headers: new Headers(),
});
const whoCdn = new Hopwalk({
  proxies: [
    loadBalancer({ trust: albSubnets }),
    oneOf({ name: "cdn", members: [acmeDefault, fastly] }),
  ],
}).resolve({ connection: tcpInput, headers });

test("without proxies, the client is the connection's", () => {
  expectTypeOf<NonNullable<typeof who0.client>["via"]>().toEqualTypeOf<"connection">();
  expectTypeOf<NonNullable<typeof who0.stoppedAt>["proxy"]>().toEqualTypeOf<"connection">();
  expectTypeOf<NonNullable<typeof who0.client>["assurance"]>().toEqualTypeOf<"STRONG" | "WEAK">();
});

test("the protocol is one of two texts or missing, the host any text or missing, and the next service's headers are plain texts", () => {
  expectTypeOf(who.protocol).toEqualTypeOf<"http" | "https" | undefined>();
  expectTypeOf(who.host).toEqualTypeOf<string | undefined>();
  expectTypeOf(who.headersForNextService()).toEqualTypeOf<Record<string, string>>();
  who.headersForNextService(nodeRequest.headers);
  who.headersForNextService(new Headers());
  who.headersForNextService([["accept", "*/*"]]);
  assertType<RequestInit>({ headers: who.headersForNextService({ accept: "*/*" }) });
  // @ts-expect-error a text is not a set of headers
  who.headersForNextService("accept: */*");
});

test("the names of the settings flow into via, stoppedAt and the views", () => {
  expectTypeOf<NonNullable<typeof who.client>["via"]>().toEqualTypeOf<
    "load-balancer" | "acme" | "connection"
  >();
  expectTypeOf<NonNullable<typeof who.stoppedAt>["proxy"]>().toEqualTypeOf<
    "load-balancer" | "acme" | "connection"
  >();
  expectTypeOf<ReturnType<typeof who.at<"acme">>["view"]>().toEqualTypeOf<AcmeView | undefined>();
  expectTypeOf<ReturnType<typeof who.at<"load-balancer">>["view"]>().toEqualTypeOf<undefined>();
  expectTypeOf<
    NonNullable<ReturnType<typeof who.at<"acme">>["view"]>["reported"]
  >().toEqualTypeOf<string>();
  expectTypeOf<NonNullable<ReturnType<typeof who.at<"acme">>["view"]>["clientIp"]>().toEqualTypeOf<
    string | undefined
  >();
  expectTypeOf<
    NonNullable<ReturnType<typeof who.at<"acme">>["view"]>["clientIpv4"]
  >().toEqualTypeOf<string | undefined>();
  expectTypeOf<NonNullable<typeof who.stoppedAt>["reason"]>().toEqualTypeOf<StopReason>();
  for (const record of who.proxies)
    expectTypeOf<typeof record.name>().toEqualTypeOf<"load-balancer" | "acme">();
});

test("an anomaly's class narrows by its code, and its concern names a proxy", () => {
  for (const a of who.anomalies) {
    if (a.code === "ACME_HEADERS_DISAGREE")
      expectTypeOf<typeof a.class>().toEqualTypeOf<"INTEGRITY">();
    if (a.code === "FOREIGN_SCRIPT") expectTypeOf<typeof a.class>().toEqualTypeOf<"INTEGRITY">();
    if (a.code === "UNEXPECTED_ACME_HEADER")
      expectTypeOf<typeof a.class>().toEqualTypeOf<"SUSPICIOUS">();
    if (a.code === "ACME_SCRIPT") expectTypeOf<typeof a.class>().toEqualTypeOf<"INFO">();
    if (a.code === AnomalyCode.STARTED_AT_PROXY)
      expectTypeOf<typeof a.class>().toEqualTypeOf<"INFO">();
    if (a.code === AnomalyCode.INTERNAL_ERROR)
      expectTypeOf<typeof a.class>().toEqualTypeOf<"INTEGRITY">();
    if ("proxy" in a.concern)
      expectTypeOf<typeof a.concern.proxy>().toEqualTypeOf<
        "load-balancer" | "acme" | "connection"
      >();
  }
});

test("visitor is an accepted client of either assurance, and via has the settings' names", () => {
  expectTypeOf<typeof who.visitor>().toEqualTypeOf<
    AcceptedClient<"load-balancer" | "acme" | "connection", "STRONG" | "WEAK"> | undefined
  >();
  if (who.visitor !== undefined) allowListed(who.visitor);
});

test("clientWith narrows via and assurance, and client itself is not an accepted client", () => {
  const strong = who.clientWith({ minimumAssurance: Assurance.STRONG });
  expectTypeOf<NonNullable<typeof strong>["via"]>().toEqualTypeOf<
    "load-balancer" | "acme" | "connection"
  >();
  expectTypeOf<NonNullable<typeof strong>["ip"]>().toEqualTypeOf<string>();
  expectTypeOf<NonNullable<typeof strong>["infrastructure"]>().toEqualTypeOf<false>();
  expectTypeOf<NonNullable<typeof strong>["assurance"]>().toEqualTypeOf<"STRONG">();
  const anyKind = who.clientWith({ minimumAssurance: Assurance.WEAK, requireFullyTrusted: true });
  expectTypeOf<NonNullable<typeof anyKind>["assurance"]>().toEqualTypeOf<"STRONG" | "WEAK">();
  expectTypeOf<NonNullable<typeof anyKind>["via"]>().toEqualTypeOf<
    "load-balancer" | "acme" | "connection"
  >();
  const plainText = who.clientWith({ minimumAssurance: "STRONG" });
  expectTypeOf<typeof plainText>().toEqualTypeOf<typeof strong>();
  const fromSettings = Assurance.STRONG as Assurance;
  const either = who.clientWith({ minimumAssurance: fromSettings });
  expectTypeOf<NonNullable<typeof either>["assurance"]>().toEqualTypeOf<"STRONG" | "WEAK">();
  assertType<boolean>(strong !== undefined && allowListed(strong));

  // @ts-expect-error clientWith narrows the assurance
  who.clientWith({ minimumAssurance: Assurance.STRONG })?.assurance === "WEAK";
  // @ts-expect-error not an assurance
  who.clientWith({ minimumAssurance: "medium" });
  // @ts-expect-error one assurance, not a list
  who.clientWith({ minimumAssurance: [Assurance.STRONG, Assurance.WEAK] });
  // @ts-expect-error the assurance is required
  who.clientWith({});
  if (who.client) {
    // @ts-expect-error client itself is not an accepted client
    allowListed(who.client);
    // @ts-expect-error an address alone is not an accepted client
    allowListed(who.client.ip);
  }
  // @ts-expect-error clientWith never returns infrastructure
  who.clientWith({ minimumAssurance: Assurance.STRONG })?.infrastructure === true;
  const clientIp = who.at("acme").view?.clientIp;
  if (clientIp !== undefined) {
    // @ts-expect-error a view's address is not an accepted client
    allowListed(clientIp);
  }
});

test("the log fields and the connection are typed by the settings", () => {
  const fields = who.logFields();
  expectTypeOf<typeof fields.clientVia>().toEqualTypeOf<
    "load-balancer" | "acme" | "connection" | undefined
  >();
  expectTypeOf<typeof fields.clientIp>().toEqualTypeOf<string | undefined>();
  expectTypeOf<ReturnType<typeof who.toJSON>>().toEqualTypeOf<typeof fields>();
  assertType<string>(JSON.stringify(who));
  const conn = who.connection;
  expectTypeOf<typeof conn.ip>().toEqualTypeOf<string | undefined>();
  if (conn.kind === "PLATFORM") expectTypeOf<typeof conn.name>().toEqualTypeOf<string>();
});

test("the result type without arguments takes any result", () => {
  function recordWho(result: ClientAddress): string | undefined {
    return result.client?.via;
  }
  recordWho(who);
  recordWho(who0);
});

test("a oneOf's names flow into stoppedAt and its view, which holds the chosen member", () => {
  expectTypeOf<NonNullable<typeof whoCdn.stoppedAt>["proxy"]>().toEqualTypeOf<
    "load-balancer" | "cdn" | "acme" | "fastly" | "connection"
  >();
  expectTypeOf<NonNullable<ReturnType<typeof whoCdn.at<"cdn">>["view"]>["chosen"]>().toEqualTypeOf<
    "acme" | "fastly" | undefined
  >();
  // @ts-expect-error a proxy has no view
  whoCdn.at("fastly").view?.reported;
  // @ts-expect-error a oneOf's view holds chosen only
  whoCdn.at("cdn").view?.reported;
  // @ts-expect-error not a member
  whoCdn.at("cdn").view?.chosen === "akamai";
});

test("a name, a code or a field the settings do not have does not compile", () => {
  // @ts-expect-error a misspelt proxy
  who.at("acmee");
  // @ts-expect-error no proxies
  who0.at("acme");
  // @ts-expect-error the connection is not a proxy
  who.at("connection");
  // @ts-expect-error not a via of these settings
  who.client?.via === "fastly";
  // @ts-expect-error the client may be undefined
  who.client.ip;
  // @ts-expect-error the view may be undefined
  who.at("load-balancer").view.reported;
  // @ts-expect-error the view may be undefined
  who.at("acme").view.reported;
  // @ts-expect-error a misspelt view field
  who.at("acme").view?.reportd;
  // @ts-expect-error a misspelt stop reason
  who.stoppedAt?.reason === "not-trustd";
  // @ts-expect-error a misspelt code
  who.anomalies.some((a) => a.code === "ACME_HEADER_DISAGREE");
  // @ts-expect-error ACME_SCRIPT is info
  who.anomalies.some((a) => a.code === "ACME_SCRIPT" && a.class === AnomalyClass.INTEGRITY);
  // @ts-expect-error no Acme proxy, no Acme codes
  who0.anomalies.some((a) => a.code === "FOREIGN_SCRIPT");
  // @ts-expect-error FOREIGN_SCRIPT is integrity
  who.anomalies.some((a) => a.code === "FOREIGN_SCRIPT" && a.class === "SUSPICIOUS");
});

test("a size for the key of a rate limit is one that a network has", () => {
  const known: { ipv4: number; ipv6: number } = { ipv4: 24, ipv6: 56 };
  const some: Partial<NetworkSizes> = known;
  expectTypeOf(who.rateLimitKey()).toEqualTypeOf<string>();
  who.rateLimitKey({});
  who.rateLimitKey({ ipv4: 1, ipv6: 1 });
  who.rateLimitKey({ ipv4: 32, ipv6: 128 });
  who.rateLimitKey({ ipv6: 56 });
  who.rateLimitKey({ ipv6: known.ipv4 > 24 ? 48 : 56 });
  who.rateLimitKey({ ipv4: 24, ipv6: known.ipv6 });
  who.rateLimitKey(known);
  who.rateLimitKey(some);
  (maybe: number | undefined) => who.rateLimitKey({ ipv4: maybe, ipv6: maybe });
  (none: undefined) => who.rateLimitKey({ ipv4: none, ipv6: 56 });
  // @ts-expect-error nothing
  who.rateLimitKey({ ipv4: 0 });
  // @ts-expect-error more than IPv4 has
  who.rateLimitKey({ ipv4: 33, ipv6: 56 });
  // @ts-expect-error more than IPv6 has
  who.rateLimitKey({ ipv4: 24, ipv6: 129 });
  // @ts-expect-error less than nothing
  who.rateLimitKey({ ipv6: -56 });
  // @ts-expect-error half a bit
  who.rateLimitKey({ ipv6: 56.5 });
  // @ts-expect-error one of the two is wrong
  who.rateLimitKey({ ipv6: known.ipv4 > 24 ? 200 : 56 });
  // @ts-expect-error a text
  who.rateLimitKey({ ipv6: "56" });
  // @ts-expect-error a misspelt name
  who.rateLimitKey({ ipV6: 56 });
});

test("expectTypeOf catches a wrong expectation", () => {
  // @ts-expect-error the assertion helper catches a wrong expectation
  expectTypeOf<NonNullable<typeof who.client>["via"]>().toEqualTypeOf<"acme">();
});
