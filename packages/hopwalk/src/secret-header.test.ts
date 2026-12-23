import { describe, expect, it, vi } from "vitest";
import { configErrorCode } from "../test/config-error-code.js";
import { headersOf, tcp } from "../test/walk-helpers.js";
import {
  type AnyProxy,
  ConfigErrorCode,
  Hopwalk,
  type HopwalkWarning,
  ipRanges,
  oneOf,
  proxy,
  secretHeader,
  type Trust,
} from "./index.js";

const HEADER = "x-origin-secret";
const SECRET = "3f9c1b7e5a2d4860";
const OLD = "0a1b2c3d4e5f6789";
const VISITOR = "203.0.113.7";

type Secret = Parameters<typeof secretHeader>[1];
type Sent = string | readonly string[] | undefined;

const named = <const N extends string>(name: N, trust: Trust, options: object = {}) =>
  proxy({ name, trust: trust as never, reads: { header: "x-cdn-client" }, ...options });
const cdn = (trust: Trust, options: object = {}) => named("cdn", trust, options);

/** An app behind these proxies, the messages of its warnings, and what it answers to a request with this secret. */
function app(...proxies: readonly AnyProxy[]) {
  const messages: string[] = [];
  const onWarning = vi.fn(({ code, message }: HopwalkWarning) => {
    messages.push(`${code}: ${message.replace(/\. See https:.*$/, "")}`);
  });
  const hopwalk = new Hopwalk({ proxies, onWarning });
  const ask = (sent: Sent, from = "198.51.100.4") =>
    hopwalk.resolve({
      connection: tcp(from),
      headers: headersOf({
        "x-cdn-client": VISITOR,
        "x-near-client": "130.176.4.9",
        ...(sent === undefined ? {} : { [HEADER]: sent }),
      }),
    });
  return { hopwalk, messages, ask };
}

describe("secretHeader", () => {
  it.each<[string, Secret, Sent, boolean]>([
    ["the secret", SECRET, SECRET, true],
    ["another first character", SECRET, `4${SECRET.slice(1)}`, false],
    ["another last character", SECRET, `${SECRET.slice(0, -1)}1`, false],
    ["capital letters in place of small ones", SECRET, SECRET.toUpperCase(), false],
    ["only its beginning", SECRET, SECRET.slice(0, -1), false],
    ["more than the secret", SECRET, `${SECRET}0`, false],
    ["the secret twice in one value", SECRET, `${SECRET}${SECRET}`, false],
    ["the header twice", SECRET, [SECRET, SECRET], false],
    ["the header twice, a guess first", SECRET, ["guess", SECRET], false],
    ["an empty header", SECRET, "", false],
    ["no header", SECRET, undefined, false],
    ["the new one of two", [SECRET, OLD], SECRET, true],
    ["the old one of two", [SECRET, OLD], OLD, true],
    ["both of two in one header", [SECRET, OLD], [SECRET, OLD], false],
    ["neither of two", [SECRET, OLD], "guess", false],
    ["the one beside a gap", [undefined, "", SECRET], SECRET, true],
    ["an empty header, beside a gap", [undefined, "", SECRET], "", false],
    ["no header, beside a gap", [undefined, "", SECRET], undefined, false],
    ["one that looks like the name of a header", "x-files-secret", "x-files-secret", true],
    ["one with a line end behind it", `${SECRET}\n`, SECRET, true],
    ["one with spaces and line ends around it", ` \t${SECRET} \r\n`, SECRET, true],
    ["one that arrives with the space behind it", `${SECRET} `, `${SECRET} `, true],
    ["one that arrives with a no-break space", `${SECRET}\u00a0`, `${SECRET}\u00a0`, true],
    ["one with a line end in a list", [OLD, `${SECRET}\n`], SECRET, true],
    ["one with a space inside", "Bearer 3f9c", "Bearer 3f9c", true],
    ["one with another space inside", "Bearer 3f9c", "Bearer3f9c", false],
    ["an empty header for a secret of spaces", " \n", "", false],
    ["a space for a secret of spaces", " \n", " ", false],
    ["a short one", "k3", "k3", true],
    ["a wrong one for a short one", "k3", "k4", false],
    ["a short one beside a long one", ["k3", SECRET], "k3", true],
    ["an empty header for a missing secret", undefined, "", false],
    ["no header for a missing secret", undefined, undefined, false],
    ["the text undefined for a missing secret", undefined, "undefined", false],
    ["an empty header for an empty secret", "", "", false],
    ["no header for an empty secret", "", undefined, false],
    ["an empty header for a list of gaps", [undefined, ""], "", false],
    ["an empty header for an empty list", [], "", false],
  ])("decides on %s", (_, secret, sent, trusted) => {
    const { visitor } = app(cdn(secretHeader(HEADER, secret))).ask(sent);
    expect(visitor).toEqual(
      trusted ? expect.objectContaining({ ip: VISITOR, assurance: "STRONG" }) : undefined,
    );
  });

  const missing = `SECRET_MISSING: hopwalk: the secret for ${HEADER} is missing where your app runs, so hopwalk can't find the address of anyone who comes through "cdn". Often an environment variable isn't set`;
  const short = `SECRET_TOO_SHORT: hopwalk: a secret for ${HEADER}, which "cdn" sends, has fewer than 12 characters. That is easy to guess, and whoever guesses it can pass for "cdn"`;
  it.each<[string, Secret, readonly string[]]>([
    ["a missing secret", undefined, [missing]],
    ["an empty one", "", [missing]],
    ["one of spaces and a line end", "  \n", [missing]],
    ["a list of gaps", [undefined, "", " "], [missing]],
    ["an empty list", [], [missing]],
    ["one of 11 characters", "a1b2c3d4e5f", [short]],
    ["one of 11 characters and a line end", "a1b2c3d4e5f\r\n", [short]],
    ["a short one before a long one", ["k3", SECRET], [short]],
    ["a short one after a long one", [SECRET, "k3"], [short]],
    ["a short one beside a gap", ["k3", undefined], [short]],
    ["two short ones", ["k3", "k4"], [short]],
    ["one of 12 characters", "a1b2c3d4e5f6", []],
    ["a long one beside a gap", [undefined, SECRET], []],
  ])("warns about %s once, at the first request that needs it", (_, secret, expected) => {
    const { hopwalk, messages, ask } = app(cdn(secretHeader(HEADER, secret)));
    hopwalk.describeSettings();
    expect(messages).toEqual([]);
    ask(undefined);
    expect(messages).toEqual(expected);
    ask("guess");
    expect(messages).toEqual(expected);
  });

  it("warns once a request reaches the proxy that needs the secret, and not before", () => {
    const nginx = proxy({ name: "nginx", trust: ["10.0.0.7"], reads: { header: "x-real-ip" } });
    const { hopwalk, messages } = app(nginx, cdn(secretHeader(HEADER, undefined)));
    const headers = headersOf({ "x-real-ip": "198.51.100.4" });
    hopwalk.resolve({ connection: tcp("198.51.100.4"), headers });
    expect(messages).toEqual([]);
    hopwalk.resolve({ connection: tcp("10.0.0.7"), headers });
    expect(messages).toEqual([missing]);
  });

  it("warns for each proxy and each header that lacks its secret, also beside ranges", () => {
    const members = [
      named("one", [
        ipRanges(["198.51.100.0/24"]),
        secretHeader("x-good", SECRET),
        secretHeader("x-one", undefined),
        secretHeader("x-two", undefined),
      ]),
      named("other", secretHeader("x-one", "")),
    ] as const;
    const { messages, ask } = app(oneOf({ name: "cdns", members }));
    ask(SECRET);
    ask(SECRET);
    const about = (header: string, name: string) =>
      missing.replace(HEADER, header).replace('"cdn"', `"${name}"`);
    expect(messages).toEqual([
      about("x-one", "one"),
      about("x-two", "one"),
      about("x-one", "other"),
    ]);
  });

  describe("without its secret, on a proxy that isn't required", () => {
    const optional = { required: false };
    const lacking = secretHeader(HEADER, undefined);
    const other = named("other", ["192.0.2.0/24"], {
      treatAsStrong: "nobody else has these addresses",
    });

    const near = named("near", ["198.51.100.0/24"], {
      reads: { header: "x-near-client" },
      treatAsStrong: "nobody else has these addresses",
    });

    it.each<[string, readonly AnyProxy[], string?]>([
      ["alone", [cdn(lacking, optional)]],
      ["beside ranges", [cdn([ipRanges(["198.51.100.0/24"]), lacking], optional)]],
      [
        "beside ranges that the address isn't in",
        [cdn([ipRanges(["198.51.100.0/24"]), lacking], optional)],
        "203.0.113.9",
      ],
      ["beside another secret", [cdn([secretHeader("x-good", SECRET), lacking], optional)]],
      ["behind another proxy", [near, cdn(lacking, optional)]],
      ["in a oneOf", [oneOf({ name: "cdns", members: [other, cdn(lacking)], required: false })]],
    ])("gives nobody an address, and never the proxy's own: %s", (_, proxies, from) => {
      const { messages, ask } = app(...proxies);
      const result = ask(SECRET, from);
      expect(result.visitor).toBeUndefined();
      expect(result.anomalies.map(({ code }) => code)).toEqual(["REQUIRED_PROXY_NOT_TRUSTED"]);
      expect(messages).toEqual([missing]);
    });

    it("leaves alone who doesn't need it: through another member, by a function, or around the proxy before it", () => {
      const cdns = oneOf({ name: "cdns", members: [other, cdn(lacking)], required: false });
      expect(app(cdns).ask(undefined, "192.0.2.9").visitor?.ip).toBe(VISITOR);
      const direct = cdn(lacking, { required: () => false });
      expect(app(direct).ask(undefined).visitor?.ip).toBe("198.51.100.4");
      const further = oneOf({
        name: "ways",
        members: [[near, cdn(lacking)], other],
        required: false,
      });
      expect(app(further).ask(undefined, "203.0.113.9").visitor?.ip).toBe("203.0.113.9");
    });

    it.each([SECRET, "k3"])("lets a request around it once it has a secret, %s", (secret) => {
      const { ask } = app(cdn(secretHeader(HEADER, secret), optional));
      expect(ask(undefined).visitor?.ip).toBe("198.51.100.4");
    });
  });

  it("never prints a secret", () => {
    const { hopwalk, messages, ask } = app(cdn(secretHeader(HEADER, ["hunter2", SECRET])));
    const printed = [
      hopwalk.describeSettings(),
      ...["hunter2", SECRET, "guess"].map((sent) => ask(sent).explain()),
      ...messages,
    ].join("\n");
    expect(printed).toContain(`credential cdn.${HEADER}`);
    expect(printed).toContain("SECRET_TOO_SHORT");
    expect(printed).not.toContain("hunter2");
    expect(printed).not.toContain(SECRET);
  });

  it.each<[string, unknown, unknown, string]>([
    ["a header's name with a slash", `${SECRET}/=`, HEADER, ConfigErrorCode.INVALID_NAME],
    ["a promise", HEADER, Promise.resolve(SECRET), ConfigErrorCode.INVALID_TRUST],
    ["a function", HEADER, () => SECRET, ConfigErrorCode.INVALID_TRUST],
    ["a number", HEADER, 4711, ConfigErrorCode.INVALID_TRUST],
    ["a number in a list", HEADER, [SECRET, 4711], ConfigErrorCode.INVALID_TRUST],
  ])("refuses %s, without printing it", (_, header, secret, code) => {
    const make = () => secretHeader(header as string, secret as string);
    expect(configErrorCode(make)).toBe(code);
    expect(make).toThrow(
      expect.objectContaining({ message: expect.not.stringMatching(/3f9c|4711/) }),
    );
  });
});
