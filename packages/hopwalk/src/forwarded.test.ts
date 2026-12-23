import { describe, expect, it } from "vitest";
import { Forwarded } from "./forwarded.js";
import { formatAddress } from "./ip-parse.js";

const VISITOR = "203.0.113.7";
const FAKED = "192.0.2.1";
const OWN = `for=${VISITOR};proto=https`;
const HOST = "shop.example";

/** The address of an entry, or what is there instead. */
function addressIn(raw: string | null, index = 0, host: string | null = HOST): string {
  const read = new Forwarded(raw, host).read(index);
  return read.kind === "address" ? formatAddress(read.ip) : read.kind;
}

describe("the address in a Forwarded header", () => {
  it.each([
    ["a plain one", OWN, VISITOR],
    ["names in capital letters", `FOR=${VISITOR};Proto=https`, VISITOR],
    ["quoted", `for="${VISITOR}"`, VISITOR],
    ["quoted, with an escape", `for="203.0.113\\.7"`, VISITOR],
    ["with a port", `for="${VISITOR}:4711"`, VISITOR],
    ["with a hidden port", `for="${VISITOR}:_x1"`, VISITOR],
    ["with a port and no quotes", `for=${VISITOR}:4711`, VISITOR],
    ["IPv6", `for="[2001:DB8::1]"`, "2001:db8::1"],
    ["IPv6 with a port", `for="[2001:db8::1]:4711"`, "2001:db8::1"],
    ["IPv6 with no quotes", "for=[2001:db8::1]", "2001:db8::1"],
    ["empty pairs and spaces", `;; for=${VISITOR} ;; `, VISITOR],
    ["after others in the entry", `proto=https;by=10.0.0.9;secret=abc;for=${VISITOR}`, VISITOR],
    ["a host with its port and no quotes", `for=${VISITOR};host=${HOST}:8443`, VISITOR],
    ["a comma and a semicolon inside quotes", `for=${VISITOR};x="a, b;c"`, VISITOR],
    ["another entry inside quotes", `for=${VISITOR};x="a, for=${FAKED};y="`, VISITOR],
    ["an escaped quote inside them", `for=${VISITOR};x="a\\", for=${FAKED};y="`, VISITOR],
    ["a backslash before the last quote", `x="a\\\\";for=${VISITOR}`, VISITOR],
    ["no for", "by=10.0.0.1", "missing"],
    ["an empty entry", "", "missing"],
    ["unknown", "for=unknown", "missing"],
    ["a hidden name", "for=_a1b2", "missing"],
    ["a hidden name and port", `for="_a1b2:_x1"`, "missing"],
    ["unknown with a port", `for="unknown:4711"`, "missing"],
    ["an empty for", "for=", "invalid"],
    ["for twice", `for=${VISITOR};for=${FAKED}`, "invalid"],
    ["another name twice", `for=${VISITOR};proto=http;proto=https`, "invalid"],
    ["no name", `=${VISITOR}`, "invalid"],
    ["a plain address", VISITOR, "invalid"],
    ["too many digits for a port", `for="${VISITOR}:123456"`, "invalid"],
    ["IPv6 with no brackets", `for="2001:db8::1"`, "invalid"],
    ["IPv4 in brackets", `for="[${VISITOR}]"`, "invalid"],
    ["a zone", `for="[fe80::1%eth0]"`, "invalid"],
    ["two addresses in quotes", `for="${VISITOR}, ${FAKED}"`, "invalid"],
    ["text after the quotes", `for="${VISITOR}"x`, "invalid"],
    ["a name of the network", "for=visitor.example", "invalid"],
    ["an open quote", `for="${VISITOR}`, "invalid"],
    ["an open quote in another value", `for=${VISITOR};x="a`, "invalid"],
    ["a quote inside another value", `for=${VISITOR};x=a"b"`, "invalid"],
    ["a very long text in brackets", `for=[${":".repeat(16_000)}`, "invalid"],
  ])("%s", (_name, raw, expected) => {
    expect(addressIn(raw)).toBe(expected);
  });

  it("is missing without the header", () => {
    expect(addressIn(null)).toBe("missing");
  });

  it("counts the entries from the right, the empty ones too", () => {
    const raw = `for=${FAKED}, ${OWN}, , for="[2001:db8::9]:80"`;
    expect([0, 1, 2, 3, 4].map((index) => addressIn(raw, index))).toEqual([
      "2001:db8::9",
      "missing",
      VISITOR,
      FAKED,
      "missing",
    ]);
    expect(new Forwarded(raw, HOST).read(4)).toEqual({
      kind: "missing",
      entries: { found: 4, needed: 5 },
    });
  });

  it.each([
    ["an open quote", `for=${FAKED};by="`],
    ["an open quote after a comma", `for=${FAKED}, for="x`],
    ["a comma inside quotes", `for="1.1.1.1, for=${FAKED}"`],
    ["a semicolon inside quotes", `for="1.1.1.1;host=evil;proto=https"`],
    ["an escaped quote", `for="x\\"`],
    ["backslashes at the end", "for=x\\\\\\"],
    ["nothing but separators", `;;=,"",`],
    ["its own list", `for=${FAKED}, for=${FAKED}`],
    ["a very long text", `for="${"\\".repeat(8000)}${'"'.repeat(8000)}`],
  ])("isn't changed by what a visitor wrote before it: %s", (_name, before) => {
    expect(addressIn(`${before}, ${OWN}`)).toBe(VISITOR);
    expect(addressIn(`${before}, ${OWN}, for=10.0.0.9`, 1)).toBe(VISITOR);
  });

  it.each([
    ["a second for", `a;for=${FAKED}`],
    ["an entry of its own", `evil.example,for=${FAKED}`],
    ["half of a pair of quotes", `a";b=.example.com`],
    ["a quote and nothing else", 'a"'],
    ["an escape", "a\\"],
  ])(
    "is refused when the visitor's Host could end the entry of a proxy that copies it: %s",
    (_name, host) => {
      const raw = `for=${FAKED};x=", for=${VISITOR};host=${host};proto=http`;
      expect(new Forwarded(raw, host).read(0)).toMatchObject({
        kind: "invalid",
        because: expect.stringContaining("Host"),
      });
      expect(new Forwarded(raw, host).value(0, "proto")).toBeUndefined();
    },
  );
});

describe("the other values of an entry", () => {
  const read = (raw: string | null, name: "host" | "proto", index = 0, host = HOST) =>
    new Forwarded(raw, host).value(index, name);

  it("gives them as text, without their quotes", () => {
    const raw = `for=${FAKED};host=evil.example;proto=http, for=${VISITOR};HOST="shop.example:8443";proto=https`;
    expect(read(raw, "host")).toBe("shop.example:8443");
    expect(read(raw, "proto")).toBe("https");
    expect(read(raw, "host", 1)).toBe("evil.example");
  });

  it("gives nothing for one that isn't there, or in an entry that can't be read", () => {
    expect(read(OWN, "host")).toBeUndefined();
    expect(read(null, "host")).toBeUndefined();
    expect(read(OWN, "proto", 1)).toBeUndefined();
    expect(read(`for=${VISITOR};for=${FAKED};proto=https`, "proto")).toBeUndefined();
  });
});

describe("random headers", () => {
  /** Random numbers that are the same on every run (mulberry32). */
  function numbers(seed: number) {
    let state = seed;
    return (limit: number) => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * limit);
    };
  }
  const PARTS = [
    ...['"', "\\", ",", ";", "=", " ", "\t", "for", "FOR", "for=", "host=", "proto=", "x", "_x"],
    ...[FAKED, `for=${FAKED}`, `"${FAKED}"`, "[2001:db8::6]", "unknown", ", ", '\\"', ":", "é"],
  ];
  const below = numbers(7239);
  const text = () => Array.from({ length: below(14) }, () => PARTS[below(PARTS.length)]).join("");

  it("never let the text before an entry change it", () => {
    for (let run = 0; run < 20_000; run += 1) {
      const raw = `${text()}, ${OWN}, for=10.0.0.9`;
      expect([addressIn(raw), addressIn(raw, 1)], raw).toEqual(["10.0.0.9", VISITOR]);
    }
  });

  it("never let a Host that a proxy copied change the address", () => {
    for (let run = 0; run < 20_000; run += 1) {
      const host = text();
      const raw = `${text()}, for=${VISITOR};host=${host};proto=https`;
      expect([VISITOR, "invalid"], raw).toContain(addressIn(raw, 0, host));
    }
  });
});
