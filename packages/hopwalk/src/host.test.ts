import { describe, expect, it, vi } from "vitest";
import { headersOf, tcp } from "../test/walk-helpers.js";
import {
  type AnyProxy,
  type BaseInput,
  ConnectionKind,
  Hopwalk,
  type HopwalkWarning,
  oneOf,
  proxy,
} from "./index.js";

const REPORTED = "x-forwarded-host";
const VISITOR = "203.0.113.7";
const GATEWAY = "10.10.3.21";
const EDGE = "10.20.0.9";
const STRANGER = "198.51.100.4";

const gatewayWith = (reads: object, more: object = {}) =>
  proxy({ name: "gateway", trust: ["10.10.0.0/16"], reads, ...more } as never);
const edgeWith = (reads: object, more: object = {}) =>
  proxy({ name: "edge", trust: ["10.20.0.0/16"], reads, ...more } as never);
const says = { forwardedFor: 1, host: "X-Forwarded-Host" };
const silent = { forwardedFor: 1 };

interface Sent {
  readonly proxies?: readonly AnyProxy[];
  readonly hosts?: readonly string[];
  readonly from?: BaseInput["connection"];
  readonly headers?: Record<string, string>;
}
/** One request to an app that is `shop.example`, `shop.de` and all of `*.shops.example`. */
function request({
  proxies = [],
  hosts = ["shop.example", "shop.de", "*.shops.example"],
  from = tcp(STRANGER),
  headers = {},
}: Sent) {
  const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
  const result = new Hopwalk({ proxies, hosts, onWarning }).resolve({
    connection: from,
    headers: headersOf(headers),
  });
  return { result, onWarning };
}
const hostFor = (sent: Sent) => request(sent).result.host;
const explained = (sent: Sent) =>
  request(sent)
    .result.explain()
    .split("\n")
    .filter((line) => line.startsWith("host:"));

describe("the name in Host, against the names of the app", () => {
  it.each<[string, string, readonly string[], string | undefined]>([
    ["one of them", "shop.de", ["shop.example", "shop.de"], "shop.de"],
    ["none of them", "evil.example", ["shop.example"], undefined],
    ["capital letters", "Shop.EXAMPLE", ["shop.example"], "shop.example"],
    ["capital letters in the list", "shop.example", ["Shop.Example"], "shop.example"],
    ["a dot at the end", "shop.example.", ["shop.example"], "shop.example"],
    ["a dot at the end in the list", "shop.example", ["shop.example."], "shop.example"],
    ["the port of https", "shop.example:443", ["shop.example"], "shop.example"],
    ["the port of http", "shop.example:80", ["shop.example"], "shop.example"],
    ["a port of https in the list", "shop.example", ["shop.example:443"], "shop.example"],
    ["a colon without a port", "shop.example:", ["shop.example"], "shop.example"],
    ["another port", "shop.example:8443", ["shop.example"], undefined],
    ["its port in the list", "shop.example.:8443", ["shop.example:8443"], "shop.example:8443"],
    ["a port in the list that isn't there", "localhost", ["localhost:3000"], undefined],
    ["one more part", "anna.shops.example", ["*.shops.example"], "anna.shops.example"],
    ["no more part", "shops.example", ["*.shops.example"], undefined],
    ["two more parts", "a.b.shops.example", ["*.shops.example"], undefined],
    ["an empty part", ".shops.example", ["*.shops.example"], undefined],
    ["the same letters at the end", "evilshops.example", ["*.shops.example"], undefined],
    ["own letters before others", "a.shops.example.evil.example", ["*.shops.example"], undefined],
    ["a star", "*.shops.example", ["*.shops.example", "*"], undefined],
    [
      "one more part and a port",
      "a.shops.example:81",
      ["*.shops.example:81"],
      "a.shops.example:81",
    ],
    ["one more part and another port", "a.shops.example:81", ["*.shops.example"], undefined],
    ["an IPv6 address", "[0:0::1]:3000", ["[::1]:3000"], "[::1]:3000"],
    ["an IPv6 address, long in the list", "[::1]", ["[0:0:0:0:0:0:0:1]"], "[::1]"],
    ["an IPv4 address", "192.0.2.1:3000", ["192.0.2.1:3000"], "192.0.2.1:3000"],
    ["any name", "anna.example", ["*"], "anna.example"],
    ["any name with a port", "Anna.Example.:8443", ["*"], "anna.example:8443"],
    ["one of them beside any", "shop.example", ["*", "shop.example"], "shop.example"],
  ])("%s", (_, host, hosts, expected) => {
    expect(hostFor({ hosts, headers: { host } })).toBe(expected);
  });

  it.each([
    "",
    ".",
    "a b.example",
    "a.example/path",
    "me@a.example",
    "https://a.example",
    "a..example",
    "a.example..",
    "a.example, b.example",
    "a.example;b",
    'a.example"',
    "a.example\\b",
    "a.example\n",
    "a.example<b>",
    "a.example%00",
    "a.example:x",
    "a.example:-1",
    "a.example:65536",
    "a.example:80:80",
    "münchen.example",
    "\u212a.example",
    "::1",
    "[::1",
    "[::1]]",
    "[a.example]",
    "[::g]",
    "[192.0.2.1]",
    "[fe80::1%25eth0]",
    `${"a".repeat(63)}.`.repeat(4),
  ])("isn't %j, even when any name may pass", (host) => {
    expect(hostFor({ hosts: ["*"], headers: { host } })).toBeUndefined();
  });
});

describe("where the name comes from", () => {
  const gateway = gatewayWith(says);
  const edge = edgeWith(says);
  const viaBoth = { "x-forwarded-for": `${VISITOR}, ${EDGE}` };

  it.each<[string, Sent, string | undefined]>([
    [
      "Host, without a proxy",
      { headers: { host: "shop.example", [REPORTED]: "shop.de" } },
      "shop.example",
    ],
    ["nowhere, without Host", { headers: { [REPORTED]: "shop.de" } }, undefined],
    [
      "Host, for somebody who went around the proxy",
      {
        proxies: [gateway],
        headers: { host: "shop.example", [REPORTED]: "shop.de", forwarded: "host=shop.de" },
      },
      "shop.example",
    ],
    [
      "Host, for somebody who went around a proxy that isn't required",
      {
        proxies: [gatewayWith(says, { required: false })],
        headers: { host: "shop.example", [REPORTED]: "shop.de" },
      },
      "shop.example",
    ],
    [
      "Host, behind a proxy whose settings name no header",
      {
        proxies: [gatewayWith(silent)],
        from: tcp(GATEWAY),
        headers: { host: "shop.example", [REPORTED]: "shop.de" },
      },
      "shop.example",
    ],
    [
      "the header that the settings name",
      {
        proxies: [gateway],
        from: tcp(GATEWAY),
        headers: { host: "app.internal", [REPORTED]: "shop.de" },
      },
      "shop.de",
    ],
    [
      "nowhere, when that header didn't come, although Host is one of the names",
      { proxies: [gateway], from: tcp(GATEWAY), headers: { host: "shop.example" } },
      undefined,
    ],
    [
      "nowhere, when a proxy copied a Host with a comma into that header",
      {
        proxies: [gateway],
        from: tcp(GATEWAY),
        headers: { [REPORTED]: "x,shop.example" },
      },
      undefined,
    ],
    [
      "nowhere, when nothing stands after the last comma",
      { proxies: [gateway], from: tcp(GATEWAY), headers: { [REPORTED]: "shop.example," } },
      undefined,
    ],
    [
      "the outer one of two proxies, when only that one is named",
      {
        proxies: [gatewayWith(silent), edge],
        from: tcp(GATEWAY),
        headers: { ...viaBoth, host: "app.internal", [REPORTED]: "shop.de" },
      },
      "shop.de",
    ],
    [
      "the inner one, when the outer one passes Host on",
      {
        proxies: [gateway, edgeWith(silent)],
        from: tcp(GATEWAY),
        headers: { ...viaBoth, host: "app.internal", [REPORTED]: "shop.de" },
      },
      "shop.de",
    ],
    [
      "the name that the outer one added, when both add one",
      {
        proxies: [gateway, edge],
        from: tcp(GATEWAY),
        headers: { ...viaBoth, [REPORTED]: "shop.de, edge.internal" },
      },
      "shop.de",
    ],
    [
      "nowhere, when there are more names than these two add",
      {
        proxies: [gateway, edge],
        from: tcp(GATEWAY),
        headers: { ...viaBoth, [REPORTED]: "shop.example, shop.de, edge.internal" },
      },
      undefined,
    ],
    [
      "nowhere, when the inner one replaced what the outer one wrote",
      {
        proxies: [gateway, edge],
        from: tcp(GATEWAY),
        headers: { ...viaBoth, [REPORTED]: "shop.example" },
      },
      undefined,
    ],
    [
      "the header of the outer one, when each writes its own",
      {
        proxies: [gateway, edgeWith({ forwardedFor: 1, host: "x-edge-host" })],
        from: tcp(GATEWAY),
        headers: { ...viaBoth, "x-edge-host": "shop.de", [REPORTED]: "shop.example" },
      },
      "shop.de",
    ],
    [
      "the inner one, for somebody who went around the outer one",
      {
        proxies: [gateway, edgeWith({ forwardedFor: 1, host: "x-edge-host" })],
        from: tcp(GATEWAY),
        headers: {
          "x-forwarded-for": STRANGER,
          "x-edge-host": "shop.de",
          [REPORTED]: "shop.example",
        },
      },
      "shop.example",
    ],
    [
      "the proxy of a oneOf that the request came through",
      {
        proxies: [
          oneOf({
            name: "entrance",
            members: [gatewayWith({ forwardedFor: 1, host: "x-gateway-host" }), edge] as never,
          }),
        ],
        from: tcp(EDGE),
        headers: { "x-gateway-host": "shop.example", [REPORTED]: "shop.de" },
      },
      "shop.de",
    ],
    [
      "a proxy in front of a platform",
      {
        proxies: [gateway],
        from: { kind: ConnectionKind.PLATFORM, name: "AWS Lambda", address: GATEWAY },
        headers: { host: "id.lambda-url.example", [REPORTED]: "shop.de" },
      },
      "shop.de",
    ],
    [
      "host in the proxy's own entry of Forwarded",
      {
        proxies: [gatewayWith({ forwarded: 1 })],
        from: tcp(GATEWAY),
        headers: {
          host: "app.internal",
          forwarded: `for=192.0.2.1;host=shop.example, host="shop.de:443";for=${VISITOR}`,
        },
      },
      "shop.de",
    ],
    [
      "Host, when that entry has no host",
      {
        proxies: [gatewayWith({ forwarded: 1 })],
        from: tcp(GATEWAY),
        headers: { host: "shop.example", forwarded: `for=192.0.2.1;host=shop.de, for=${VISITOR}` },
      },
      "shop.example",
    ],
    [
      "nowhere, when that entry has an empty host, as HAProxy writes it for a Host that it refuses",
      {
        proxies: [gatewayWith({ forwarded: 1 })],
        from: tcp(GATEWAY),
        headers: { host: "shop.example", forwarded: `host="";for=${VISITOR}` },
      },
      undefined,
    ],
    [
      "nowhere, when Host could have ended that entry",
      {
        proxies: [gatewayWith({ forwarded: 1 })],
        from: tcp(GATEWAY),
        headers: { host: "a;host=shop.de", forwarded: `for=${VISITOR};proto=https;host=shop.de` },
      },
      undefined,
    ],
    [
      "the header that the settings name, before Forwarded",
      {
        proxies: [gatewayWith({ forwarded: 1, host: REPORTED })],
        from: tcp(GATEWAY),
        headers: { [REPORTED]: "shop.de", forwarded: `for=${VISITOR};host=shop.example` },
      },
      "shop.de",
    ],
    [
      "the entry of the outer one of two proxies in Forwarded",
      {
        proxies: [gatewayWith({ forwarded: 1 }), edgeWith({ forwarded: 1 })],
        from: tcp(GATEWAY),
        headers: {
          forwarded: `host=evil.example, for=${VISITOR};host=shop.de, for=${EDGE};host=edge.internal`,
        },
      },
      "shop.de",
    ],
    [
      "the inner entry, when the outer one doesn't say it",
      {
        proxies: [gatewayWith({ forwarded: 1 }), edgeWith({ forwarded: 1 })],
        from: tcp(GATEWAY),
        headers: { forwarded: `host=shop.example, for=${VISITOR}, for=${EDGE};host=shop.de` },
      },
      "shop.de",
    ],
  ])("%s", (_, sent, expected) => {
    const headers = { "x-forwarded-for": VISITOR, ...sent.headers };
    const { result, onWarning } = request({ ...sent, headers });
    expect(result.host).toBe(expected);
    expect(onWarning).not.toHaveBeenCalled();
  });

  it("takes any name for *, also there", () => {
    const sent = { proxies: [gateway], from: tcp(GATEWAY), hosts: ["*"] };
    const names = { host: "app.internal", [REPORTED]: "Anna.example" };
    expect(hostFor({ ...sent, headers: { "x-forwarded-for": VISITOR, ...names } })).toBe(
      "anna.example",
    );
    expect(hostFor({ ...sent, headers: { host: "app.internal" } })).toBe("app.internal");
  });

  it("changes nothing about the visitor, whatever it holds and even when it can't be read", () => {
    const get = (name: string) => {
      if (name === "host" || name === REPORTED) throw new Error("two spellings");
      return name === "x-forwarded-for" ? VISITOR : null;
    };
    for (const proxies of [[gateway], [gatewayWith(silent)]]) {
      const result = new Hopwalk({ proxies, hosts: ["*"] }).resolve({
        connection: tcp(GATEWAY),
        headers: { get },
      });
      expect(result.client).toMatchObject({ ip: VISITOR });
      expect([result.fullyTrusted, result.anomalies]).toEqual([true, []]);
      expect(result.host).toBeUndefined();
    }
  });

  it("is read while the request is resolved, and only with hosts in the settings", () => {
    const get = vi.fn((name: string) => (name === "host" ? "shop.example" : null));
    const input = { connection: tcp(STRANGER), headers: { get } };
    const result = new Hopwalk({ hosts: ["shop.example"] }).resolve(input);
    get.mockClear();
    expect(result.host).toBe("shop.example");
    expect(get).not.toHaveBeenCalled();
    new Hopwalk().resolve(input);
    expect(get).not.toHaveBeenCalledWith("host");
  });
});

describe("an app that asks for the name without hosts in its settings", () => {
  it("gets none, and one warning that says what to write", () => {
    const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
    const result = new Hopwalk({ onWarning }).resolve({
      connection: tcp(STRANGER),
      headers: headersOf({ host: "shop.example" }),
    });
    expect(Object.keys(result)).not.toContain("host");
    expect(JSON.stringify(result)).not.toContain("host");
    expect(result.explain()).not.toContain("host:");
    result.headersForNextService();
    expect(onWarning).not.toHaveBeenCalled();
    expect([result.host, result.host]).toEqual([undefined, undefined]);
    expect(onWarning.mock.calls.map(([{ code, message }]) => [code, message])).toEqual([
      ["HOSTS_MISSING", expect.stringContaining('hosts: ["shop.example"]')],
    ]);
  });

  it("gets none and no such warning when hopwalk couldn't read the request", () => {
    const onWarning = vi.fn<(warning: HopwalkWarning) => void>();
    const hopwalk = new Hopwalk({ hosts: ["shop.example"], onWarning });
    expect(hopwalk.resolve(undefined as never).host).toBeUndefined();
    expect(onWarning.mock.calls.map(([{ code }]) => code)).toEqual(["INPUT_UNREADABLE"]);
  });
});

describe("explain() on the name", () => {
  const gateway = gatewayWith(says);
  it.each<[string, Sent, string]>([
    ["Host", { headers: { host: "Shop.example" } }, "shop.example, from Host"],
    [
      "a header",
      { proxies: [gateway], from: tcp(GATEWAY), headers: { [REPORTED]: "shop.de" } },
      "shop.de via gateway, from x-forwarded-host",
    ],
    [
      "Forwarded",
      {
        proxies: [gatewayWith({ forwarded: 1 })],
        from: tcp(GATEWAY),
        headers: { forwarded: `for=${VISITOR};host=shop.de` },
      },
      "shop.de via gateway, from host in forwarded",
    ],
    ["no Host", {}, "none, because Host didn't come"],
    [
      "no such header",
      { proxies: [gateway], from: tcp(GATEWAY), headers: { host: "shop.example" } },
      "none via gateway, because x-forwarded-host didn't come",
    ],
    [
      "too few names",
      {
        proxies: [gateway, edgeWith(says)],
        from: tcp(GATEWAY),
        headers: { "x-forwarded-for": `${VISITOR}, ${EDGE}`, [REPORTED]: "shop.de" },
      },
      'none via edge, because x-forwarded-host has 1 of 2 names. Take host out of the reads of "gateway" if it passes this header on',
    ],
    [
      "too many names",
      { proxies: [gateway], from: tcp(GATEWAY), headers: { [REPORTED]: "shop.de, shop.example" } },
      "none via gateway, because x-forwarded-host has 2 names, and your settings expect 1. Either the visitor wrote one too, or a proxy adds one whose reads have no host",
    ],
    [
      "a name that the app doesn't have",
      { headers: { host: "Evil.example" } },
      "none, because evil.example in Host isn't in hosts",
    ],
    [
      "a name of the app with another port",
      { headers: { host: "shop.example:8443" } },
      "none, because hosts has shop.example without the port 8443 that Host has. If your visitors use this port, add it there",
    ],
    [
      "a text that is no name, without its content",
      { headers: { host: "<script>" } },
      "none, because Host has 8 characters that are no name",
    ],
  ])("%s", (_, sent, expected) => {
    const headers = { "x-forwarded-for": VISITOR, ...sent.headers };
    expect(explained({ ...sent, headers })).toEqual([`host: ${expected}`]);
  });
});

it.each(["münchen.example", "*.münchen.example", "ÉCOLE.example"])(
  "takes %s in the form that the error at start leads to",
  (name) => {
    const hosts = [new URL(`https://${name}`).host];
    const { host } = new URL(`https://${name.replace("*", "anna")}`);
    expect(host).toContain("xn--");
    expect(hostFor({ hosts, headers: { host } })).toBe(host);
  },
);

describe("mistakes in hosts", () => {
  it.each<[string, unknown, string]>([
    [
      "no list",
      "shop.example",
      'hosts is a list of the names of your app, such as ["shop.example"]',
    ],
    ["an empty list", [], 'hosts is a list of the names of your app, such as ["shop.example"]'],
    ["no text", [undefined], "hosts[0] is not a text"],
    ["a whole address", ["https://Shop.example/cart?a=1"], 'write "shop.example"'],
    ["a whole address with a port", ["http://localhost:3000"], 'write "localhost:3000"'],
    ["a slash at the end", ["shop.example/"], 'write "shop.example"'],
    ["a whole address with a star", ["https://*.shops.example/"], 'write "*.shops.example"'],
    [
      "other letters",
      ["shop.example", "münchen.example"],
      'write what new URL("https://münchen.example").host gives',
    ],
    ["a star in the middle", ["shop.*.example"], "* stands alone, or for the first part"],
    ["a star for a part of a part", ["*shop.example"], "* stands alone, or for the first part"],
    ["a star with a port", ["*:3000"], "* stands alone, or for the first part"],
    ["a star before an address", ["*.[::1]"], "* stands alone, or for the first part"],
    ["a dot in place of the star", [".shops.example"], 'write "*.shops.example"'],
    [
      "an address without brackets",
      ["::1"],
      "such as shop.example, *.shops.example, localhost:3000 or [::1]",
    ],
    ["an empty text", [""], "such as shop.example, *.shops.example, localhost:3000 or [::1]"],
    ["a space", ["shop example"], "such as shop.example, *.shops.example, localhost:3000 or [::1]"],
  ])("stop the app at start: %s", (_, hosts, says) => {
    expect(() => new Hopwalk({ hosts } as never)).toThrow(
      expect.objectContaining({ code: "INVALID_OPTION", message: expect.stringContaining(says) }),
    );
  });
});
