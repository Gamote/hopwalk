import { describe, expect, it } from "vitest";
import { headersOf, tcp } from "../test/walk-helpers.js";
import {
  Assurance,
  createAdapter,
  Hopwalk,
  type HopwalkInput,
  ipRanges,
  proxy,
  replaceableRanges,
} from "./index.js";

const DOCS = "https://github.com/Gamote/hopwalk/blob/main/docs/reference/codes.md";
/** Four equal parts of IPv4, and two of IPv6. */
const LIST = [
  "198.51.100.0/26",
  "198.51.100.64/26",
  "198.51.100.128/26",
  "198.51.100.192/26",
  "2001:db8::/33",
  "2001:db8:8000::/33",
];
const [FIRST = "", ...REST] = LIST;
const LARGE = "198.51.100.0/24";
/** Ranges of four addresses, no two of them beside each other. */
const small = (count: number) =>
  Array.from({ length: count }, (_, i) => `192.0.${2 + (i >> 5)}.${(i & 31) * 8}/30`);
const [LOST = "", ...KEPT] = small(3);

const through = (edge: string): HopwalkInput => ({
  connection: tcp(edge),
  headers: headersOf({ "x-forwarded-for": "203.0.113.7" }),
});

describe("replaceableRanges", () => {
  it("counts a new list from the next request on, and keeps the address of an earlier one", () => {
    const trust = replaceableRanges(LIST);
    const settings = new Hopwalk({
      proxies: [proxy({ name: "cdn", trust, reads: { forwardedFor: 1 } })],
      minimumAssurance: Assurance.WEAK,
    });
    const visitor = (edge: string) => settings.resolve(through(edge)).visitor;
    const earlier = settings.resolve(through("198.51.100.1"));
    expect(visitor("192.0.2.1")).toBeUndefined();

    expect(trust.replace([...REST, "192.0.2.0/24"])).toEqual({
      replaced: true,
      added: ["192.0.2.0/24"],
      removed: [FIRST],
    });

    expect(visitor("192.0.2.1")).toMatchObject({ ip: "203.0.113.7", assurance: "WEAK" });
    expect(visitor("198.51.100.1")).toBeUndefined();
    expect(earlier.visitor?.ip).toBe("203.0.113.7");
    expect([trust.has("192.0.2.1"), trust.has("198.51.100.1"), trust.has("no address")]).toEqual([
      true,
      false,
      false,
    ]);
    expect(trust.exclusive).toBeUndefined();
    expect(settings.describeSettings()).toContain("198.51.100.64/26");
    expect(settings.describeSettings()).not.toContain(FIRST);
  });

  it("counts a new list in allowOnly and allowAllExcept too", () => {
    const list = replaceableRanges(LIST);
    const adapter = createAdapter(new Hopwalk(), {
      name: "custom",
      input: (address: { readonly from: string }) => through(address.from),
    });
    const only = adapter.allowOnly(list);
    const except = adapter.allowAllExcept(list);
    const ask = () => {
      const request = { from: "192.0.2.1" };
      adapter.capture(request);
      return [only(request)?.reason, except(request)?.reason];
    };
    expect(ask()).toEqual(["NOT_IN_LIST", undefined]);
    list.replace([...LIST, "192.0.2.0/24"]);
    expect(ask()).toEqual([undefined, "BLOCKED"]);
  });

  it.each<[string, readonly string[], readonly string[]]>([
    ["exactly three quarters of the addresses", LIST, REST],
    ["the same addresses, cut differently", LIST, ["198.51.100.0/24", "2001:db8::/32"]],
    ["the same addresses, cut finer", [LARGE, "2001:db8::/32"], LIST],
    [
      "64 ranges merged into one",
      Array.from({ length: 64 }, (_, i) => `198.51.100.${i * 4}/30`),
      [LARGE],
    ],
    ["more addresses", LIST, [...LIST, "192.0.2.0/24", "2001:db9::/32"]],
    ["a range twice, which counts once", [FIRST, FIRST, ...REST], [...REST, ...REST]],
    [
      "exactly three quarters of the ranges, IPv4 and IPv6 together",
      [LARGE, "192.0.2.0/30", "192.0.2.8/30", "2001:db8::/32"],
      [LARGE, "192.0.2.0/30", "2001:db8::/32"],
    ],
    [
      "one range less, which the old list had three times",
      [LARGE, LOST, LOST, LOST, ...KEPT],
      [LARGE, ...KEPT],
    ],
    [
      "one range less, which the old list had with two others inside it",
      [LARGE, "203.0.113.0/29", "203.0.113.0/30", "203.0.113.4/30", ...KEPT],
      [LARGE, ...KEPT],
    ],
    ["the first IPv6 ranges", [FIRST], LIST],
    ["another private network, when the old list had one", ["10.0.0.0/16"], ["10.0.0.0/8"]],
    [
      "another kind of private network, when the old list had one",
      ["100.64.0.0/10"],
      ["100.64.0.0/10", "10.0.0.0/8"],
    ],
    ["a private network beside public ones", [...LIST, "10.0.0.0/26"], [...LIST, "10.0.1.0/26"]],
  ])("takes a list with %s", (_, old, next) => {
    const set = replaceableRanges(old);
    expect(set.replace(next)).toMatchObject({ replaced: true });
  });

  it("says nothing was added or removed when the list is the same in another order", () => {
    expect(replaceableRanges(LIST).replace([...LIST].reverse())).toEqual({
      replaced: true,
      added: [],
      removed: [],
    });
  });

  const covers = (kept: number, what: string) =>
    `hopwalk: the new list covers only ${kept}% of the ${what} of the old one, and less than 75% looks like a part of a list or a different one`;
  const less = (kept: number, version: 4 | 6) => covers(kept, `IPv${version} addresses`);
  const refused = (code: string, problem: string) =>
    `hopwalk: ${problem}. See ${DOCS}#${code.toLowerCase()}`;
  const page = `<!DOCTYPE html><html><body>${"down for maintenance ".repeat(500)}</body></html>`;
  it.each<[string, unknown, string]>([
    ["an empty one", [], refused("EMPTY_RANGES", "the range list is empty")],
    [
      "an error page, of which the message shows only the start",
      [page],
      refused("INVALID_RANGE", `${JSON.stringify(`${page.slice(0, 60)}…`)} is not a range`),
    ],
    [
      "one with a line that was cut off",
      [...LIST, "2001:db8:80"],
      refused("INVALID_RANGE", '"2001:db8:80" is not a range'),
    ],
    [
      "one with a wrong network",
      [...LIST, "192.0.2.1/24"],
      refused("INVALID_RANGE", '"192.0.2.1/24" has host bits set under its prefix'),
    ],
    [
      "one that trusts almost anyone",
      [...LIST, "11.0.0.0/8"],
      refused(
        "RANGE_TOO_WIDE",
        "the ranges 198.51.100.0/26, 198.51.100.64/26, 198.51.100.128/26, 198.51.100.192/26 and more hold more global addresses than a /8 (IPv4) or a /16 (IPv6); a set that wide would trust, let in or refuse almost anyone",
      ),
    ],
    ["one that lost half of its IPv4 addresses", LIST.slice(2), less(50, 4)],
    [
      "one that lost one address more than a quarter",
      [
        ...REST.slice(1),
        "198.51.100.64/27",
        "198.51.100.96/28",
        "198.51.100.112/29",
        "198.51.100.120/30",
        "198.51.100.124/31",
        "198.51.100.126",
      ],
      less(74, 4),
    ],
    ["one without its IPv6 addresses", LIST.slice(0, 4), less(0, 6)],
    ["another vendor's", ["192.0.2.0/24", "2001:db9::/32"], less(0, 4)],
    [
      "one with a private network",
      [...LIST, "10.0.0.0/8"],
      "hopwalk: the new list adds 10.0.0.0/8, which has private or local addresses, and the old one has none",
    ],
    [
      "one with a network around a local one",
      [...LIST, "169.254.0.0/15"],
      "hopwalk: the new list adds 169.254.0.0/15, which has private or local addresses, and the old one has none",
    ],
    [
      "nothing",
      undefined,
      refused("INVALID_RANGE", "a range list holds range strings and IpRanges only"),
    ],
    [
      "one that throws what isn't even text",
      new Proxy([], {
        get: () => {
          throw Object.create(null);
        },
      }),
      "hopwalk: the new list can't be read, because reading it throws",
    ],
    ...[
      ["x".repeat(80), "is not a range"],
      ["192.0.2.0/24, ".repeat(6), "holds more than one range"],
      [`192.0.2.0/${"9".repeat(80)}`, "has an invalid prefix"],
    ].map(([text = "", problem]): [string, unknown, string] => [
      `one with a long text that ${problem}`,
      [text],
      expect.stringContaining(`${JSON.stringify(`${text.slice(0, 60)}…`)} ${problem}`),
    ]),
  ])("keeps the old list for %s", (_, next, message) => {
    const set = replaceableRanges(LIST);
    expect(set.replace(next as readonly string[])).toEqual({ replaced: false, message });
    expect(set.has("198.51.100.1")).toBe(true);
    expect(set.has("192.0.2.1")).toBe(false);
  });

  it.each([
    "100.64.0.0/10",
    "100.100.0.0/16",
    "100.0.0.0/9",
    "198.18.0.0/15",
    "198.19.7.0/24",
    "198.16.0.0/14",
    "192.0.0.0/24",
    "192.0.0.8",
    "192.0.0.0/23",
    "2001:2::/48",
    "2001:2:0:7::/64",
    "2001:2::/47",
  ])("keeps the old list for one with %s, which no visitor can have", (range) => {
    const set = replaceableRanges(LIST);
    expect(set.replace([...LIST, range])).toEqual({
      replaced: false,
      message: expect.stringContaining("which has private or local addresses"),
    });
    expect(set.has("198.51.100.1")).toBe(true);
  });

  const mostly = ["198.18.0.0/16", "198.19.0.0/16", "2001:db8::/32"];
  it.each<[string, readonly string[], readonly string[], string]>([
    [
      "3 of 249 ranges, which have nearly all addresses",
      [...mostly, ...small(246)],
      mostly,
      covers(1, "ranges"),
    ],
    [
      "one range less than three quarters",
      [LARGE, ...small(70)],
      [LARGE, ...small(52)],
      covers(74, "ranges"),
    ],
    [
      "half of two small ranges gone",
      [LARGE, "2001:db8::/32", "192.0.2.0/30", "192.0.2.8/30"],
      [LARGE, "2001:db8::/32", "192.0.2.0/31", "192.0.2.8/31"],
      covers(50, "ranges"),
    ],
    [
      "one range left, which had five others inside it",
      [LARGE, ...[25, 26, 27, 28, 29].map((prefix) => `198.51.100.0/${prefix}`), ...KEPT],
      [LARGE],
      covers(33, "ranges"),
    ],
    ["only the largest range gone", [LARGE, ...small(9)], small(9), less(12, 4)],
  ])("keeps the old list for one with %s", (_, old, next, message) => {
    const set = replaceableRanges(old);
    expect(set.replace(next)).toEqual({ replaced: false, message });
    expect(old.every((range) => set.has(range.replace(/\/.*/, "")))).toBe(true);
  });

  it("measures against the last list it took, not the first", () => {
    const set = replaceableRanges(LIST.slice(0, 4));
    expect(set.replace(LIST.slice(1, 4)).replaced).toBe(true);
    expect(set.replace(LIST.slice(2, 4))).toEqual({ replaced: false, message: less(66, 4) });
  });

  it("stops the app at start inside another set, which would keep the first list", () => {
    const set = replaceableRanges(LIST);
    const reason = "only the proxy can use these addresses";
    const together = () => ipRanges([set, "192.0.2.0/24"]);
    const exclusive = () => ipRanges(set, { exclusive: reason });
    for (const make of [together, exclusive])
      expect(make).toThrow(
        refused(
          "INVALID_RANGE",
          "ipRanges can't take a set from replaceableRanges, because it would keep the first list for good; use that set alone, and put every range into its list",
        ),
      );
  });

  it("stops the app at start for a first list that is broken", () => {
    expect(() => replaceableRanges([])).toThrow(expect.objectContaining({ code: "EMPTY_RANGES" }));
  });

  it("does what counting the addresses and the ranges one by one says, for random lists", () => {
    let state = 7;
    const below = (limit: number) => {
      state = (state * 48271) % 2147483647;
      return state % limit;
    };
    /** Below 256 one is an IPv4 address, and from there on an IPv6 network that begins with the same bytes. */
    const randomList = () =>
      Array.from({ length: 1 + below(9) }, () => {
        const size = 2 ** below(7);
        return { from: below(512 / size) * size, size };
      });
    const texts = (list: ReturnType<typeof randomList>) =>
      list.map(({ from, size }) => {
        const last = from % 256;
        const network =
          from < 256 ? `198.51.100.${last}` : `c633:64${last.toString(16).padStart(2, "0")}::`;
        return `${network}/${32 - Math.log2(size)}`;
      });
    const addresses = (list: ReturnType<typeof randomList>) =>
      new Set(list.flatMap(({ from, size }) => Array.from({ length: size }, (_, i) => from + i)));
    const percent = (part: number, all: number) => Math.floor((part * 100) / all);
    const taken = { true: 0, false: 0 };
    for (let round = 0; round < 1_500; round++) {
      const [old, next] = [randomList(), randomList()];
      if (below(3) > 0) next.push(...old.slice(below(2)));
      const before = addresses(old);
      const after = addresses(next);
      const lost = ([4, 6] as const).flatMap((version) => {
        const all = [...before].filter((address) => address < 256 === (version === 4));
        const kept = all.filter((address) => after.has(address)).length;
        return kept * 4 < all.length * 3 ? [less(percent(kept, all.length), version)] : [];
      });
      const isInside = (a: (typeof old)[number], b: (typeof old)[number]) =>
        a.from >= b.from && a.from + a.size <= b.from + b.size;
      const ranges = old.filter(
        (range, i) =>
          !old.some((other, j) => isInside(range, other) && (other.size > range.size || j < i)),
      );
      const whole = ranges.filter((range) => [...addresses([range])].every((a) => after.has(a)));
      if (whole.length * 4 < ranges.length * 3)
        lost.push(covers(percent(whole.length, ranges.length), "ranges"));
      const [message] = lost;
      const result = replaceableRanges(texts(old)).replace(texts(next));
      expect([texts(old), texts(next), result]).toEqual([
        texts(old),
        texts(next),
        message === undefined
          ? expect.objectContaining({ replaced: true })
          : { replaced: false, message },
      ]);
      taken[`${result.replaced}`]++;
    }
    expect(Math.min(taken.true, taken.false)).toBeGreaterThan(300);
  });
});
