import { describe, expect, it, vi } from "vitest";
import { headersOf, tcp } from "../test/walk-helpers.js";
import {
  type AnyProxy,
  type BaseInput,
  ConnectionKind,
  defineProxy,
  exclusiveConnection,
  Hopwalk,
  type HopwalkWarning,
  oneOf,
  proxy,
} from "./index.js";

const PROTO = "x-forwarded-proto";
const VISITOR = "203.0.113.7";
const CDN = "172.68.4.9";
const FROM_NGINX = "10.10.3.21";
/** A visitor who connects to the app without a proxy. */
const direct = tcp("198.51.100.4");

const nginx = proxy({
  name: "nginx",
  trust: ["10.10.0.0/16"],
  reads: { forwardedFor: 1, protocol: "X-Forwarded-Proto" },
});
const silent = proxy({ name: "silent", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } });
const cdnWith = (protocol: string | undefined, required?: boolean) =>
  proxy({
    name: "cdn",
    trust: ["172.64.0.0/13"],
    reads: { header: "x-cdn-client", protocol },
    required,
  });
const pods = proxy({
  name: "pods",
  trust: ["10.0.0.0/16"],
  reads: { forwardedFor: 1, protocol: PROTO },
  repeats: true,
});
const forwards = (name: string, trust: string, reads: object = { forwarded: 1 }) =>
  proxy({ name, trust: [trust], reads } as never);
type Spec = Parameters<typeof defineProxy>[0];
/** A proxy that is asked for its protocol by a function. */
const asked = (protocol: unknown, extra: Record<string, unknown> = {}) =>
  defineProxy({
    name: "asked",
    trust: ["10.10.0.0/16"],
    reads: { forwardedFor: 1, values: ["x-context", "x-port"] },
    read: (at: { forwardedFor(entries: number): unknown }) => at.forwardedFor(1),
    protocol,
    ...extra,
  } as unknown as Spec);

interface Sent {
  readonly from?: BaseInput["connection"];
  readonly own?: unknown;
  readonly headers?: Record<string, string>;
}
/** What an app gets for one request: the result, and the warnings before and after it asks for the protocol. */
function ask(proxies: readonly AnyProxy[], { from = tcp(FROM_NGINX), own, headers = {} }: Sent) {
  const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
  const result = new Hopwalk({ proxies, onWarning }).resolve({
    connection: from,
    headers: headersOf({ "x-forwarded-for": VISITOR, ...headers }),
    protocol: own as never,
  });
  const before = onWarning.mock.calls.map(([{ code }]) => code);
  const { protocol } = result;
  const messages = onWarning.mock.calls
    .slice(before.length)
    .map(([{ code, message }]) => `${code}: ${message.replace(/^hopwalk: |\. See .*$/g, "")}`);
  return { result, protocol, before, messages };
}

describe("the protocol of a request", () => {
  it.each<[string, readonly AnyProxy[], Sent, "http" | "https" | undefined]>([
    ["no proxy", [], { from: direct, own: "http" }, "http"],
    ["no proxy, and the app has the certificate", [], { from: direct, own: "https" }, "https"],
    [
      "no proxy, and a header that nobody vouches for",
      [],
      { from: direct, own: "http", headers: { [PROTO]: "https" } },
      "http",
    ],
    ["an input that doesn't say it", [], { from: direct }, undefined],
    ["an input that says something else", [], { from: direct, own: "https:" }, undefined],
    ["a proxy that says https", [nginx], { own: "http", headers: { [PROTO]: "https" } }, "https"],
    [
      "a proxy that says http, to an app with a certificate",
      [nginx],
      { own: "https", headers: { [PROTO]: "http" } },
      "http",
    ],
    ["a WebSocket", [nginx], { headers: { [PROTO]: "ws" } }, "http"],
    [
      "a proxy in front of a platform, in a header of its own",
      [
        proxy({
          name: "front",
          trust: ["10.10.0.0/16"],
          reads: { forwardedFor: 1, protocol: "x-front-proto" },
        }),
      ],
      {
        from: { kind: ConnectionKind.PLATFORM, name: "aws-lambda", address: FROM_NGINX },
        own: "https",
        headers: { "x-front-proto": "http", [PROTO]: "https" },
      },
      "http",
    ],
    [
      "a proxy that is part of a platform, which names no address then",
      [
        proxy({
          name: "alb",
          trust: exclusiveConnection("only the load balancer may invoke it"),
          reads: { forwardedFor: 1, protocol: PROTO },
        }),
      ],
      {
        from: { kind: ConnectionKind.PLATFORM, name: "aws-lambda" },
        headers: { [PROTO]: "http" },
      },
      "http",
    ],
    ["a WebSocket over TLS", [nginx], { headers: { [PROTO]: "wss" } }, "https"],
    ["other letters and spaces", [nginx], { headers: { [PROTO]: " HTTPS " } }, "https"],
    [
      "around the proxy, with a made-up header",
      [nginx],
      { from: direct, own: "http", headers: { [PROTO]: "https" } },
      "http",
    ],
    [
      "a proxy whose settings name no header",
      [silent],
      { own: "http", headers: { [PROTO]: "https" } },
      undefined,
    ],
    [
      "the outer one of two, by a header of its own",
      [nginx, cdnWith("x-cdn-proto")],
      {
        headers: {
          "x-forwarded-for": CDN,
          "x-cdn-client": VISITOR,
          "x-cdn-proto": "https",
          [PROTO]: "http",
        },
      },
      "https",
    ],
    [
      "the outer one of two, whose header the inner one passes on",
      [silent, cdnWith(PROTO)],
      { headers: { "x-forwarded-for": CDN, "x-cdn-client": VISITOR, [PROTO]: "https" } },
      "https",
    ],
    [
      "around the outer one, which writes the same header",
      [nginx, cdnWith(PROTO)],
      { headers: { "x-cdn-client": "192.0.2.1", [PROTO]: "http" } },
      "http",
    ],
    [
      "around the outer one, which isn't required",
      [nginx, cdnWith(PROTO, false)],
      { headers: { [PROTO]: "https" } },
      "https",
    ],
    [
      "one of two ways",
      [oneOf({ name: "way-in", members: [[nginx], cdnWith("x-cdn-proto")] })],
      { headers: { [PROTO]: "https", "x-cdn-proto": "http" } },
      "https",
    ],
    [
      "one that repeats, passed once",
      [pods],
      { from: tcp("10.0.9.9"), headers: { [PROTO]: "https" } },
      "https",
    ],
    [
      "one that repeats, behind a CDN with a header of its own",
      [pods, cdnWith("x-cdn-proto")],
      {
        from: tcp("10.0.9.9"),
        headers: {
          "x-forwarded-for": `${CDN}, 10.0.5.1`,
          "x-cdn-client": VISITOR,
          "x-cdn-proto": "https",
          [PROTO]: "http",
        },
      },
      "https",
    ],
    [
      "a proxy that sent no address",
      [nginx, cdnWith("x-cdn-proto")],
      { own: "http", headers: { "x-forwarded-for": CDN, "x-cdn-proto": "https" } },
      undefined,
    ],
    [
      "a visitor who left before the app looked",
      [nginx],
      { from: { kind: ConnectionKind.TCP }, own: "http" },
      undefined,
    ],
    [
      "a proxy on a Unix socket",
      [
        proxy({
          name: "nginx",
          trust: exclusiveConnection("only nginx can open the socket"),
          reads: { forwardedFor: 1, protocol: PROTO },
        }),
      ],
      { from: { kind: ConnectionKind.UNIX_SOCKET }, own: "http", headers: { [PROTO]: "https" } },
      "https",
    ],
    [
      "the PROXY protocol, which has no word for it",
      [proxy({ name: "nlb", trust: ["10.10.0.0/16"], reads: { proxyProtocol: true } })],
      {
        from: { kind: ConnectionKind.PROXY_PROTOCOL, address: FROM_NGINX, source: VISITOR },
        own: "https",
        headers: { [PROTO]: "http" },
      },
      undefined,
    ],
    [
      "a proxy's own health check, which it sends over its own connection",
      [
        proxy({
          name: "nginx",
          trust: ["10.10.0.0/16"],
          reads: { header: "x-real-ip", protocol: PROTO },
          healthCheck: { userAgent: "Health-Check/1" },
        }),
      ],
      { own: "http", headers: { "user-agent": "Health-Check/1", [PROTO]: "https" } },
      "http",
    ],
    [
      "the entry of a proxy that is read from Forwarded, and no other header",
      [forwards("nginx", "10.10.0.0/16")],
      {
        headers: {
          forwarded: `for=${VISITOR};proto=http, for=${VISITOR};proto=HTTPS`,
          [PROTO]: "http",
        },
      },
      "https",
    ],
    [
      "the entry of the outermost of two",
      [forwards("nginx", "10.10.0.0/16"), forwards("cdn", "172.64.0.0/13", { forwarded: 2 })],
      {
        headers: {
          forwarded: `for=192.0.2.1;proto=http, for=${VISITOR};proto=https, for=10.9.9.9;proto=http, for=${CDN};proto=http`,
        },
      },
      "https",
    ],
    [
      "a header that is named beside Forwarded",
      [forwards("nginx", "10.10.0.0/16", { forwarded: 1, protocol: PROTO })],
      { headers: { forwarded: `for=${VISITOR};proto=http`, [PROTO]: "https" } },
      "https",
    ],
    [
      "a function",
      [asked((at: { value(name: string): string }) => at.value("x-context").slice(6))],
      { headers: { "x-context": "proto=https" } },
      "https",
    ],
    [
      "a function that no header came for",
      [asked((at: { value(name: string): string }) => at.value("x-context") ?? "http")],
      {},
      "http",
    ],
    [
      "a function beside a header, which the function wins over",
      [asked(() => "https", { reads: { forwardedFor: 1, protocol: PROTO } })],
      { headers: { [PROTO]: "http" } },
      "https",
    ],
  ])("is right without a warning: %s", (_, proxies, sent, expected) => {
    const { protocol, before, messages } = ask(proxies, sent);
    expect({ protocol, before, messages }).toEqual({
      protocol: expected,
      before: [],
      messages: [],
    });
  });

  const undefinedSo = "so protocol is undefined";
  const should = (name: string) =>
    `PROTOCOL_MISSING: "${name}" should say whether a visitor used http or https, but`;
  const write = (name: string) => `Let "${name}" write it on every request`;
  it.each<[string, readonly AnyProxy[], Sent, string]>([
    [
      "no header",
      [nginx],
      {},
      `${should("nginx")} ${PROTO} didn't come, ${undefinedSo}. ${write("nginx")}`,
    ],
    ...["ftp", "https, http", "", "https:"].map(
      (text): [string, readonly AnyProxy[], Sent, string] => [
        `the text ${JSON.stringify(text)}`,
        [nginx],
        { headers: { [PROTO]: text } },
        `${should("nginx")} ${PROTO} says neither, ${undefinedSo}. ${write("nginx")}`,
      ],
    ),
    ...[
      ["no proto in Forwarded", "", "its entry in Forwarded has no proto"],
      ["another proto in Forwarded", ";proto=ftp", "proto in Forwarded says neither"],
    ].map(([name = "", more, cause]): [string, readonly AnyProxy[], Sent, string] => [
      name,
      [forwards("nginx", "10.10.0.0/16")],
      { headers: { forwarded: `for=${VISITOR}${more}`, [PROTO]: "https" } },
      `${should("nginx")} ${cause}, ${undefinedSo}. Let "nginx" write it there, or name the header that it writes as protocol`,
    ]),
    [
      "two proxies that write the same header",
      [nginx, cdnWith(PROTO)],
      { headers: { "x-forwarded-for": CDN, "x-cdn-client": VISITOR, [PROTO]: "http" } },
      `PROTOCOL_MISSING: "nginx" is nearer to your app than "cdn" and writes ${PROTO} too. What "cdn" wrote about the visitor is lost then, ${undefinedSo}. If your settings for "nginx" name this header as protocol, let it pass the header on, and take protocol out there`,
    ],
    [
      "two that write the same header, with another one between them",
      [
        nginx,
        cdnWith("x-cdn-proto"),
        proxy({
          name: "far",
          trust: ["192.0.2.0/24"],
          reads: { header: "x-far", protocol: PROTO },
        }),
      ],
      {
        headers: {
          "x-forwarded-for": CDN,
          "x-cdn-client": "192.0.2.9",
          "x-far": VISITOR,
          [PROTO]: "http",
        },
      },
      `PROTOCOL_MISSING: "nginx" is nearer to your app than "far" and writes ${PROTO} too. What "far" wrote about the visitor is lost then, ${undefinedSo}. If your settings for "nginx" name this header as protocol, let it pass the header on, and take protocol out there`,
    ],
    [
      "one that repeats, passed twice",
      [pods],
      {
        from: tcp("10.0.9.9"),
        headers: { "x-forwarded-for": `${VISITOR}, 10.0.5.1`, [PROTO]: "http" },
      },
      `PROTOCOL_MISSING: a request came through "pods" more than once, and each time it writes ${PROTO}. What the outermost one wrote about the visitor is lost then, ${undefinedSo}`,
    ],
    [
      "a platform that took the request from the proxy and writes the same header",
      [nginx],
      {
        from: {
          kind: ConnectionKind.PLATFORM,
          name: "aws-lambda",
          address: FROM_NGINX,
          forwardedFor: 1,
        },
        own: "https",
        headers: { "x-forwarded-for": `${VISITOR}, ${FROM_NGINX}`, [PROTO]: "https" },
      },
      `PROTOCOL_MISSING: "aws-lambda" is nearer to your app than "nginx" and writes ${PROTO} too. What "nginx" wrote about the visitor is lost then, ${undefinedSo}. Let "nginx" write it in a header of its own, and name that one as protocol`,
    ],
    [
      "a function that finds nothing in its header",
      [asked((at: { value(name: string): string }) => at.value("x-context"))],
      { headers: { "x-context": "none" } },
      `${should("asked")} x-context says neither, ${undefinedSo}. ${write("asked")}`,
    ],
    [
      "a function that finds nothing in two",
      [
        asked(
          (at: { value(name: string): string }) => void [at.value("X-Context"), at.value("x-port")],
        ),
      ],
      {},
      `${should("asked")} x-context and x-port didn't come, ${undefinedSo}. ${write("asked")}`,
    ],
    [
      "a function that reads nothing",
      [asked(() => undefined)],
      {},
      `${should("asked")} its protocol function gave neither, ${undefinedSo}`,
    ],
  ])("is undefined with a warning for %s, once somebody asks", (_, proxies, sent, message) => {
    const { result, protocol, before, messages } = ask(proxies, sent);
    expect({ protocol, before, messages }).toEqual({
      protocol: undefined,
      before: [],
      messages: [message],
    });
    expect(result.visitor ?? result.client).toMatchObject({ ip: VISITOR });
  });

  it("warns once for each proxy, however often the app asks", () => {
    const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
    const hopwalk = new Hopwalk({
      proxies: [oneOf({ name: "way-in", members: [nginx, pods] })],
      onWarning,
    });
    for (const from of [FROM_NGINX, "10.0.9.9", FROM_NGINX])
      for (const result of [
        hopwalk.resolve({
          connection: tcp(from),
          headers: headersOf({ "x-forwarded-for": VISITOR }),
        }),
      ])
        expect([result.protocol, result.protocol]).toEqual([undefined, undefined]);
    expect(onWarning.mock.calls.map(([{ message }]) => /"(\w+)"/.exec(message)?.[1])).toEqual([
      "nginx",
      "pods",
    ]);
  });

  it.each<[string, unknown, RegExp]>([
    [
      "throws",
      () => {
        throw new Error("broken");
      },
      /broken/,
    ],
    ["returns a promise", async () => "https", /returned a promise/],
    ["returns something else than text", () => true, /must return text or undefined/],
    [
      "reads a header it didn't declare",
      (at: { value(name: string): string }) => at.value(PROTO),
      /x-forwarded-proto is not declared/,
    ],
  ])(
    "keeps the address when the protocol function %s, and says what failed",
    (_, protocol, expected) => {
      const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
      const result = new Hopwalk({ proxies: [asked(protocol)], onWarning }).resolve({
        connection: tcp(FROM_NGINX),
        headers: headersOf({ "x-forwarded-for": VISITOR, [PROTO]: "https" }),
      });
      expect(result.client).toMatchObject({ ip: VISITOR, via: "asked" });
      expect([result.fullyTrusted, result.anomalies]).toEqual([true, []]);
      expect(result.protocol).toBeUndefined();
      expect(onWarning.mock.calls.map(([{ code }]) => code)).toEqual([
        "UNEXPECTED_ERROR",
        "PROTOCOL_MISSING",
      ]);
      expect(String(onWarning.mock.calls[0]?.[0].error)).toMatch(expected);
      expect(onWarning.mock.calls[0]?.[0].message).toContain("the protocol function of asked");
      expect(onWarning.mock.calls[1]?.[0].message).toContain("its protocol function failed");
    },
  );

  it("tells the function whether another proxy stood before this one, and how the app was called", () => {
    const seen: unknown[] = [];
    const last = asked(
      (at: { isFirst: boolean; connection: unknown }) => {
        seen.push([at.isFirst, at.connection]);
        return "https";
      },
      { trust: ["172.64.0.0/13", "10.10.0.0/16"] },
    );
    const inner = proxy({
      name: "inner",
      trust: ["10.20.0.0/16"],
      reads: { forwardedFor: 1 },
      required: false,
    });
    ask([inner, last], {
      from: tcp("10.20.0.9"),
      headers: { "x-forwarded-for": `${VISITOR}, ${CDN}` },
    });
    ask([inner, last], { from: tcp(FROM_NGINX) });
    expect(seen).toEqual([
      [false, tcp("10.20.0.9")],
      [true, tcp(FROM_NGINX)],
    ]);
  });

  it.each([
    ["the header", nginx, PROTO, `${PROTO} can't be read`],
    [
      "Forwarded, from which it doesn't take the address,",
      asked(undefined, { reads: { forwardedFor: 1, forwarded: 1 } }),
      "forwarded",
      "Forwarded can't be read",
    ],
    [
      "the second header of a function",
      asked((at: { value(name: string): string }) => at.value("x-context") ?? at.value("x-port")),
      "x-port",
      "x-context and x-port can't be read",
    ],
  ])(
    "keeps the address when %s can't be read, as with two spellings in an AWS Lambda event",
    (_, position, header, cause) => {
      const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
      const result = new Hopwalk({ proxies: [position], onWarning }).resolve({
        connection: tcp(FROM_NGINX),
        headers: {
          get: (name) => {
            if (name === header) throw new Error("two spellings");
            return name === "x-forwarded-for" ? VISITOR : null;
          },
        },
      });
      expect(result.client).toMatchObject({ ip: VISITOR });
      expect([result.fullyTrusted, result.anomalies]).toEqual([true, []]);
      expect(onWarning).not.toHaveBeenCalled();
      expect(result.protocol).toBeUndefined();
      expect(onWarning.mock.calls.map(([{ message }]) => message)).toEqual([
        expect.stringContaining(`but ${cause}, so`),
      ]);
    },
  );

  it("is read while the request is resolved, so that a kept result doesn't need its headers", () => {
    const get = vi.fn((name: string) => (name === PROTO ? "https" : VISITOR));
    const result = new Hopwalk({ proxies: [nginx] }).resolve({
      connection: tcp(FROM_NGINX),
      headers: { get },
    });
    get.mockClear();
    expect(result.protocol).toBe("https");
    expect(get).not.toHaveBeenCalled();
  });

  it.each<[string, readonly AnyProxy[], Sent, string]>([
    ["a header", [nginx], { headers: { [PROTO]: "https" } }, `https via nginx, from ${PROTO}`],
    [
      "two headers",
      [asked((at: { value(name: string): string }) => at.value("x-port") ?? at.value("x-context"))],
      { headers: { "x-context": "http" } },
      "http via asked, from x-port and x-context",
    ],
    ["a function that reads none", [asked(() => "https")], {}, "https via asked"],
    ["the app's own connection", [], { from: direct, own: "http" }, "http via connection"],
    ["a header that didn't come", [nginx], {}, `none via nginx, because ${PROTO} didn't come`],
    [
      "a header that the nearer proxy wrote again",
      [
        silent,
        cdnWith(PROTO),
        proxy({
          name: "far",
          trust: ["192.0.2.0/24"],
          reads: { header: "x-far", protocol: PROTO },
        }),
      ],
      { headers: { "x-forwarded-for": CDN, "x-cdn-client": "192.0.2.9", "x-far": VISITOR } },
      `none via far, because cdn writes ${PROTO} too`,
    ],
    [
      "one that repeats",
      [pods],
      { from: tcp("10.0.9.9"), headers: { "x-forwarded-for": `${VISITOR}, 10.0.5.1` } },
      `none via pods, because ${PROTO} was written more than once`,
    ],
  ])("is explained in a line of its own: %s", (_, proxies, sent, line) => {
    const { result, before } = ask(proxies, sent);
    const lines = result.explain().split("\n");
    expect(lines.filter((text) => text.startsWith("protocol"))).toEqual([`protocol: ${line}`]);
    expect(lines[lines.indexOf(`protocol: ${line}`) - 1]).toMatch(/^client: /);
    expect(before).toEqual([]);
  });

  it("isn't among the fields that a logger goes through, because reading it can warn", () => {
    const { result } = ask([nginx], {});
    expect(Object.keys(result)).not.toContain("protocol");
    expect(JSON.stringify(result)).not.toContain("protocol");
  });

  it("reaches the app's own functions as the input has it", () => {
    const required = vi.fn(() => true);
    const optional = proxy({
      name: "optional",
      trust: ["10.99.0.0/16"],
      reads: { forwardedFor: 1 },
      required,
    });
    ask([optional], { own: "https" });
    ask([optional], {});
    expect(required.mock.calls.map(([input]: unknown[]) => (input as BaseInput).protocol)).toEqual([
      "https",
      undefined,
    ]);
  });
});
