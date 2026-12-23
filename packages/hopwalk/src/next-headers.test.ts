import { describe, expect, it, vi } from "vitest";
import { headersOf, tcp } from "../test/walk-helpers.js";
import {
  AnomalyClass,
  type AnyProxy,
  Assurance,
  credential,
  defineProxy,
  type HeadersLike,
  Hopwalk,
  ipRanges,
  oneOf,
  proxy,
  secretHeader,
} from "./index.js";

const VISITOR = "203.0.113.7";
const MADE_UP = "192.0.2.1";
const FROM_NGINX = "10.10.3.21";
const only = ipRanges(["10.10.0.0/16"], { exclusive: "only nginx connects to the app" });
const nginx = proxy({
  name: "nginx",
  trust: only,
  reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
});

interface Sent {
  readonly proxies?: readonly AnyProxy[];
  readonly from?: string;
  readonly headers?: Record<string, string>;
  readonly minimumAssurance?: Assurance;
  readonly hosts?: readonly string[];
}
/** What the app hands on for one request, which came through nginx unless it says otherwise. */
function handedOn(
  { proxies = [nginx], from = FROM_NGINX, headers = {}, minimumAssurance, hosts }: Sent,
  given?: unknown,
) {
  return new Hopwalk({ proxies, minimumAssurance, hosts, onWarning: () => {} })
    .resolve({
      connection: tcp(from),
      headers: headersOf({ "x-forwarded-for": VISITOR, "x-forwarded-proto": "https", ...headers }),
    })
    .headersForNextService(given as HeadersLike | undefined);
}
const found = { "x-forwarded-for": VISITOR, "x-forwarded-proto": "https" };

describe("the headers for the next service", () => {
  const shared = proxy({ name: "nginx", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } });
  const objecting = defineProxy({
    name: "cdn",
    trust: only,
    reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
    anomalies: { "stranger-in-between": AnomalyClass.INTEGRITY },
    read: (at) => {
      at.notFullyTrusted("stranger-in-between");
      return at.forwardedFor(1);
    },
  });

  it.each<[string, Sent, Record<string, string>]>([
    ["the visitor and the protocol", {}, found],
    [
      "no address for somebody who went around the proxy",
      { from: "198.51.100.4", headers: { "x-forwarded-for": MADE_UP } },
      {},
    ],
    ["no address for one that is only WEAK", { proxies: [shared] }, {}],
    [
      "a WEAK one when the settings accept it",
      { proxies: [shared], minimumAssurance: Assurance.WEAK },
      { "x-forwarded-for": VISITOR },
    ],
    [
      "no address that a proxy objected to",
      { proxies: [objecting], minimumAssurance: Assurance.WEAK },
      { "x-forwarded-proto": "https" },
    ],
    [
      "the host that the settings name",
      { hosts: ["*.shops.example", "*"], headers: { host: "Anna.shops.example" } },
      { ...found, "x-forwarded-host": "anna.shops.example" },
    ],
    [
      "no host that only * let through",
      { hosts: ["shop.example", "*"], headers: { host: "evil.example" } },
      found,
    ],
    [
      "no protocol that nobody can say",
      { headers: { "x-forwarded-proto": "ftp" } },
      { "x-forwarded-for": VISITOR },
    ],
  ])("hold %s", (_, sent, expected) => {
    expect(handedOn(sent)).toEqual(expected);
    const given = {
      "x-forwarded-for": MADE_UP,
      "x-forwarded-proto": "wss",
      "x-forwarded-host": "evil.example",
    };
    expect(handedOn(sent, given)).toEqual(expected);
  });

  it("give the next service, whose only proxy is this app, the same visitor and nothing made up", () => {
    const next = new Hopwalk({
      proxies: [
        proxy({
          name: "web",
          trust: ipRanges(["10.0.0.0/24"], { exclusive: "only the web app connects" }),
          reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
        }),
      ],
      onWarning: () => {},
    });
    const seenBy = (sent: Sent, given: Record<string, string>) => {
      const { visitor, protocol } = next.resolve({
        connection: tcp("10.0.0.5"),
        headers: headersOf(handedOn(sent, given)),
      });
      return [visitor?.ip, protocol];
    };
    expect(seenBy({}, { "x-forwarded-for": `${MADE_UP}, ${VISITOR}` })).toEqual([VISITOR, "https"]);
    const around = { from: "198.51.100.4", headers: { "x-forwarded-for": MADE_UP } };
    expect(seenBy(around, { "x-forwarded-for": MADE_UP })).toEqual([undefined, undefined]);
  });

  it.each([
    "Forwarded",
    "Forwarded-For",
    "X-Forwarded",
    "X-Forwarded-By",
    "X-Forwarded-For",
    "X-Forwarded-Host",
    "X-Forwarded-Port",
    "X-Forwarded-Prefix",
    "X-Forwarded-Proto",
    "X-Forwarded-Server",
    "X-Original-Forwarded-For",
    "X-Original-For",
    "X-Original-Proto",
    "X-Original-Host",
    "X-Real-IP",
    "X-Client-IP",
    "Client-IP",
    "X-Cluster-Client-IP",
    "X-Remote-IP",
    "X-Remote-Addr",
    "True-Client-IP",
    "CF-Connecting-IP",
    "CF-Connecting-IPv6",
    "CF-Pseudo-IPv4",
    "CF-Visitor",
    "Fastly-Client-IP",
    "CloudFront-Viewer-Address",
    "X-Envoy-External-Address",
    "X-Azure-ClientIP",
    "X-Azure-SocketIP",
    "X-AppEngine-User-IP",
    "Fly-Client-IP",
    "DO-Connecting-IP",
    "X-Vercel-Forwarded-For",
    "X-NF-Client-Connection-IP",
    "X-Scheme",
    "X-Url-Scheme",
    "Front-End-Https",
    "Proxy-Client-IP",
    "WL-Proxy-Client-IP",
    "X-ProxyUser-Ip",
    "CloudFront-Forwarded-Proto",
    "Connection",
  ])("never hold %s as it came, however it is written", (name) => {
    for (const spelling of [name, name.toLowerCase(), name.toUpperCase().replaceAll("-", "_")])
      expect(handedOn({}, { [spelling]: MADE_UP })).toEqual(found);
  });

  it("never hold a header that the settings read, however it is written", () => {
    const own = defineProxy({
      name: "own",
      trust: only,
      reads: {
        headers: ["x-visitor"],
        values: ["x-visitor-kind"],
        protocol: "x-visitor_scheme",
        host: "x-asked-for",
      },
      read: (at) => at.header("x-visitor"),
    });
    const given = {
      "X-Visitor": "1",
      x_visitor_kind: "2",
      "X-Visitor-Scheme": "3",
      "X-Asked-For": "evil.example",
      "x-other": "4",
    };
    expect(
      handedOn(
        { proxies: [own], headers: { "x-visitor": VISITOR, "x-visitor_scheme": "http" } },
        given,
      ),
    ).toEqual({ "x-other": "4", "x-forwarded-for": VISITOR, "x-forwarded-proto": "http" });
  });

  const secret = secretHeader("X-Nginx_Secret", "3f9c1b7e5d2a4086");
  const reads = { forwardedFor: 1 } as const;
  const other = proxy({ name: "other", trust: ["192.0.2.0/24"], reads });
  it.each<[string, AnyProxy]>([
    ["alone", proxy({ name: "nginx", trust: secret, reads })],
    ["beside ranges", proxy({ name: "nginx", trust: [only, secret], reads })],
    [
      "after another secret",
      proxy({
        name: "nginx",
        trust: [secretHeader("x-first-secret", "0b7d1e93c5a84f26"), secret],
        reads,
      }),
    ],
    [
      "of a proxy of their own",
      defineProxy({ name: "nginx", trust: secret, reads, read: (at) => at.forwardedFor(1) }),
    ],
    [
      "of a member of a oneOf",
      oneOf({ name: "ways", members: [other, proxy({ name: "nginx", trust: secret, reads })] }),
    ],
    [
      "further out in a member of a oneOf, on a way that wasn't taken",
      oneOf({
        name: "ways",
        members: [
          proxy({ name: "inner", trust: only, reads }),
          [other, proxy({ name: "nginx", trust: secret, reads })],
        ],
      }),
    ],
    [
      "that is missing",
      proxy({
        name: "nginx",
        trust: secretHeader("x-nginx-secret", undefined),
        reads,
        required: () => false,
      }),
    ],
  ])("never hold a header that secretHeader checks, however it is written: %s", (_, position) => {
    const sent = { proxies: [position], headers: { "x-nginx_secret": "3f9c1b7e5d2a4086" } };
    for (const spelling of ["X-Nginx-Secret", "x-nginx_secret", "X_NGINX_SECRET"])
      expect(handedOn(sent, { [spelling]: "3f9c1b7e5d2a4086", "x-other": "4" })).toEqual({
        ...handedOn(sent),
        "x-other": "4",
      });
  });

  it("hold every other header, and a secret that a credential checks as well", () => {
    const withSecret = proxy({
      name: "nginx",
      trust: credential("x-secret", ({ headers }) => headers.get("x-secret") === "s3cret"),
      reads: { forwardedFor: 1 },
    });
    const given = {
      Host: "shop.example.com",
      cookie: "a=1; b=2",
      "x-secret": "s3cret",
      "x-forwarder": "1",
      "x-request-id": "7",
      upgrade: "websocket",
    };
    expect(handedOn({ proxies: [withSecret], headers: { "x-secret": "s3cret" } }, given)).toEqual({
      host: "shop.example.com",
      cookie: "a=1; b=2",
      "x-secret": "s3cret",
      "x-forwarder": "1",
      "x-request-id": "7",
      upgrade: "websocket",
      "x-forwarded-for": VISITOR,
    });
  });

  const lists = { accept: "text/html, */*", cookie: "a=1; b=2" };
  it.each<[string, unknown, Record<string, string>]>([
    [
      "Fetch's Headers",
      new Headers({ Accept: "text/html", "X-Real-IP": MADE_UP }),
      { accept: "text/html" },
    ],
    [
      "pairs, one name twice",
      [
        ["Accept", "text/html"],
        ["accept", "*/*"],
        ["cookie", "a=1"],
        ["Cookie", "b=2"],
      ],
      lists,
    ],
    ["an object with lists", { accept: ["text/html", "*/*"], cookie: ["a=1", "b=2"] }, lists],
    ["values that are missing", { accept: undefined, te: null }, {}],
    [
      "an HTTP/2 request, whose method and path no other request takes",
      { ":method": "GET", ":path": "/", ":authority": "shop.example.com", accept: "*/*" },
      { accept: "*/*" },
    ],
    ["nothing", undefined, {}],
    ["null", null, {}],
    ["a text", "x-real-ip: 192.0.2.1", {}],
    ["a list that holds no pairs", [1, 2], {}],
    [
      "an object that can't be read",
      {
        get accept() {
          throw new Error("gone");
        },
      },
      {},
    ],
  ])("take %s", (_, given, expected) => {
    expect(handedOn({}, given)).toEqual({ ...expected, ...found });
  });

  it("leave what they were given as it was", () => {
    const given = Object.freeze({ "X-Real-IP": MADE_UP, accept: "*/*" });
    const set = vi.fn();
    handedOn({}, new Proxy(given, { set, deleteProperty: set, defineProperty: set }));
    expect(set).not.toHaveBeenCalled();
  });
});
