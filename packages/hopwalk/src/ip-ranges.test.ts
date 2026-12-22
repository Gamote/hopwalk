import { describe, expect, it } from "vitest";
import { configErrorCode } from "../test/config-error-code.js";
import { ConfigErrorCode } from "./config-error.js";
import { formatAddress, parseAddress, parseIp } from "./ip-parse.js";
import { assertTrustable, describeRanges, ipRanges, specialSet } from "./ip-ranges.js";
import { specialRanges } from "./ip-special.js";

function ip(text: string): string {
  const parsed = parseIp(text);
  if (parsed === undefined) throw new Error(`not an address: ${text}`);
  return parsed;
}

describe("ipRanges", () => {
  it("matches addresses by their bytes", () => {
    const set = ipRanges(["10.0.0.0/8", "2001:db8::/32"]);
    expect(set.has(ip("10.1.2.3"))).toBe(true);
    expect(set.has(ip("11.0.0.1"))).toBe(false);
    expect(set.has(ip("2001:db8::7"))).toBe(true);
    expect(set.has(ip("2001:db9::7"))).toBe(false);
  });

  it.each(["203.0.113.199", "2001:db8:ff00:aa55:8001:7ffe:1234:abcd"])(
    "compares the bits under the prefix and no others, for every prefix length of %s",
    (address) => {
      const bits = Array.from(parseAddress(address)?.bytes ?? [], (byte) =>
        byte.toString(2).padStart(8, "0"),
      ).join("");
      const text = (value: string) => {
        const bytes = Uint8Array.from(value.match(/.{8}/g) ?? [], (byte) =>
          Number.parseInt(byte, 2),
        );
        return formatAddress({ version: bytes.length === 4 ? 4 : 6, bytes });
      };
      expect(text(bits)).toBe(address);
      const wrong: string[] = [];
      for (let prefix = 0; prefix <= bits.length; prefix++) {
        const network = text(bits.slice(0, prefix).padEnd(bits.length, "0"));
        const set = specialSet([`${network}/${prefix}`]);
        for (let bit = 0; bit < bits.length; bit++) {
          const flipped = bits[bit] === "0" ? "1" : "0";
          const other = text(bits.slice(0, bit) + flipped + bits.slice(bit + 1));
          if (set.has(other) !== bit >= prefix) wrong.push(`${other} in ${network}/${prefix}`);
        }
      }
      expect(wrong).toEqual([]);
    },
  );

  it("matches an IPv4-mapped address against an IPv4 range (advisory class: mapped addresses in ranges)", () => {
    const set = ipRanges(["10.0.0.0/8"]);
    expect(set.has(ip("::ffff:10.1.2.3"))).toBe(true);
    expect(set.has(ip("::ffff:0a01:0203"))).toBe(true);
  });

  it("converts an IPv4-mapped range of /96 or longer and refuses a shorter one", () => {
    expect(ipRanges(["::ffff:10.0.0.0/104"]).has(ip("10.200.0.1"))).toBe(true);
    expect(ipRanges(["::ffff:203.0.113.7"]).has(ip("203.0.113.7"))).toBe(true);
    expect(configErrorCode(() => ipRanges(["::ffff:0:0/95"]))).toBe(ConfigErrorCode.INVALID_RANGE);
  });

  it("reads a bare address as a range of one", () => {
    const set = ipRanges(["203.0.113.7", "2001:db8::1"]);
    expect(set.has(ip("203.0.113.7"))).toBe(true);
    expect(set.has(ip("203.0.113.8"))).toBe(false);
    expect(set.has(ip("203.0.113.70"))).toBe(false);
    expect(set.has(ip("2001:db8::1"))).toBe(true);
  });

  it.each([
    ["prefix too long", "10.0.0.0/33"],
    ["IPv6 prefix too long", "2001:db8::/129"],
    ["prefix with a leading zero", "10.0.0.0/08"],
    ["prefix left out after the slash", "10.0.0.0/"],
    ["prefix left out after the slash, which is not /0", "0.0.0.0/"],
    ["short address", "10.0.0/8"],
    ["host bits under the prefix", "10.0.0.5/24"],
    ["host bits under the prefix, the last bit not among them", "10.0.0.4/24"],
    ["prefix that lost its last digit", "131.0.72.0/2"],
    ["IPv6 prefix that lost its last digit", "2c0f:f248::/3"],
    ["not a range", "anywhere"],
    ["a zone", "fe80::%eth0/64"],
    ["a port", "10.0.0.1:80"],
  ])("refuses %s as INVALID_RANGE", (_, text) => {
    expect(configErrorCode(() => ipRanges([text]))).toBe(ConfigErrorCode.INVALID_RANGE);
  });

  it.each([
    ["loopback", "write specialRanges.loopback "],
    ["linklocal", "write specialRanges.linkLocal "],
    ["uniquelocal", "write ipRanges([specialRanges.privateIpv4, specialRanges.uniqueLocal]) "],
    ["10.0.0.0/8,172.16.0.0/12", 'text.split(",")'],
    ["10.0.0.0/8, loopback", 'text.split(",")'],
  ])("says what to write instead of %s", (text, hint) => {
    expect(configErrorCode(() => ipRanges([text]))).toBe(ConfigErrorCode.INVALID_RANGE);
    expect(() => ipRanges([text])).toThrow(hint);
  });

  it("refuses an item that is neither a range nor a set", () => {
    expect(configErrorCode(() => ipRanges([42 as unknown as string]))).toBe(
      ConfigErrorCode.INVALID_RANGE,
    );
  });

  it("drops empty items, then refuses an empty list", () => {
    expect(configErrorCode(() => ipRanges([]))).toBe(ConfigErrorCode.EMPTY_RANGES);
    expect(configErrorCode(() => ipRanges(["", " ", "\t"]))).toBe(ConfigErrorCode.EMPTY_RANGES);
    expect(ipRanges(["", "10.0.0.0/8"]).has(ip("10.0.0.1"))).toBe(true);
  });

  it.each([
    ["0.0.0.0/0"],
    ["::/0"],
    ["::ffff:0:0/96"],
    ["2.0.0.0/7"],
    ["2000::/15"],
    ["240.0.0.0/4"],
  ])("refuses %s as RANGE_TOO_WIDE", (text) => {
    expect(configErrorCode(() => ipRanges([text]))).toBe(ConfigErrorCode.RANGE_TOO_WIDE);
  });

  it("sums global addresses over the ranges of a set", () => {
    expect(configErrorCode(() => ipRanges(["1.0.0.0/8"]))).toBeUndefined();
    expect(configErrorCode(() => ipRanges(["1.0.0.0/8", "2.0.0.0/8"]))).toBe(
      ConfigErrorCode.RANGE_TOO_WIDE,
    );
    expect(configErrorCode(() => ipRanges(["2001::/16"]))).toBeUndefined();
    expect(configErrorCode(() => ipRanges(["2001::/16", "2002::/16"]))).toBe(
      ConfigErrorCode.RANGE_TOO_WIDE,
    );
  });

  it("does not count private, loopback, unique local and link-local space", () => {
    expect(
      configErrorCode(() =>
        ipRanges([
          "10.0.0.0/8",
          "172.16.0.0/12",
          "192.168.0.0/16",
          "127.0.0.0/8",
          "169.254.0.0/16",
          "fc00::/7",
          "fe80::/10",
        ]),
      ),
    ).toBeUndefined();
    expect(configErrorCode(() => ipRanges(["10.0.0.0/7"]))).toBeUndefined();
    expect(configErrorCode(() => ipRanges(["8.0.0.0/6"]))).toBe(ConfigErrorCode.RANGE_TOO_WIDE);
  });

  it("is shared unless declared exclusive, and prints the reason", () => {
    expect(ipRanges(["10.0.0.0/8"]).exclusive).toBeUndefined();
    expect(
      ipRanges(["10.0.0.0/8"], { exclusive: "only the load balancer reaches the app" }).exclusive,
    ).toBe("only the load balancer reaches the app");
  });

  it("allows exclusive only on private, loopback and unique local ranges", () => {
    const reason = "nothing else reaches the port";
    expect(
      configErrorCode(() =>
        ipRanges(["10.0.0.0/8", "192.168.1.0/24", "127.0.0.1", "fd00::/8", "::1"], {
          exclusive: reason,
        }),
      ),
    ).toBeUndefined();
    expect(configErrorCode(() => ipRanges(["100.64.0.0/10"], { exclusive: reason }))).toBe(
      ConfigErrorCode.EXCLUSIVE_NOT_PRIVATE,
    );
    expect(configErrorCode(() => ipRanges(["169.254.0.0/16"], { exclusive: reason }))).toBe(
      ConfigErrorCode.EXCLUSIVE_NOT_PRIVATE,
    );
    expect(configErrorCode(() => ipRanges(["198.51.100.0/24"], { exclusive: reason }))).toBe(
      ConfigErrorCode.EXCLUSIVE_NOT_PRIVATE,
    );
    expect(configErrorCode(() => ipRanges(["10.0.0.0/7"], { exclusive: reason }))).toBe(
      ConfigErrorCode.EXCLUSIVE_NOT_PRIVATE,
    );
  });

  it("refuses a reason that is not text, an empty one, and one that parses as an address or a range", () => {
    expect(
      configErrorCode(() => ipRanges(["10.0.0.0/8"], { exclusive: 42 as unknown as "x" })),
    ).toBe(ConfigErrorCode.INVALID_REASON);
    expect(configErrorCode(() => ipRanges(["10.0.0.0/8"], { exclusive: "" as "x" }))).toBe(
      ConfigErrorCode.INVALID_REASON,
    );
    expect(configErrorCode(() => ipRanges(["10.0.0.0/8"], { exclusive: "  " }))).toBe(
      ConfigErrorCode.INVALID_REASON,
    );
    expect(configErrorCode(() => ipRanges(["10.0.0.0/8"], { exclusive: "10.0.5.0/24" }))).toBe(
      ConfigErrorCode.INVALID_REASON,
    );
    expect(configErrorCode(() => ipRanges(["10.0.0.0/8"], { exclusive: "10.0.5.7" }))).toBe(
      ConfigErrorCode.INVALID_REASON,
    );
    for (const invisible of ["\n", "\u00a0", " \t ", "\u200b", "\u0001"]) {
      expect(configErrorCode(() => ipRanges(["10.0.0.0/8"], { exclusive: invisible }))).toBe(
        ConfigErrorCode.INVALID_REASON,
      );
    }
  });

  it("takes the union of sets and strings, shared unless declared again", () => {
    const a = ipRanges(["10.0.0.0/8"], { exclusive: "a" });
    const union = ipRanges([a, "192.168.0.0/16"]);
    expect(union.has(ip("10.0.0.1"))).toBe(true);
    expect(union.has(ip("192.168.4.4"))).toBe(true);
    expect(union.exclusive).toBeUndefined();
  });

  it("re-declares one set alone", () => {
    const declared = ipRanges(specialRanges.loopback, {
      exclusive: "only nginx on this host listens",
    });
    expect(declared.exclusive).toBe("only nginx on this host listens");
    expect(declared.has(ip("127.0.0.1"))).toBe(true);
    expect(declared.has(ip("::1"))).toBe(true);
    expect(specialRanges.loopback.exclusive).toBeUndefined();
  });

  it("answers false for text that is not an address", () => {
    expect(ipRanges(["10.0.0.0/8"]).has("not an address")).toBe(false);
  });

  it("is frozen", () => {
    expect(Object.isFrozen(ipRanges(["10.0.0.0/8"]))).toBe(true);
  });

  it("is described by its first six ranges and how many more it holds", () => {
    const six = [
      "10.0.0.0/8",
      "172.16.0.0/12",
      "192.168.0.0/16",
      "2001:db8::/32",
      "203.0.113.7",
      "fd00::/8",
    ];
    const shown =
      "10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 2001:db8::/32, 203.0.113.7/32, fd00::/8";
    expect(describeRanges(ipRanges(six))).toBe(shown);
    expect(describeRanges(ipRanges([...six, "198.51.100.0/24"]))).toBe(`${shown} and 1 more`);
  });
});

describe("special sets in trust lists and unions", () => {
  it("count for RANGE_TOO_WIDE in a union", () => {
    expect(configErrorCode(() => ipRanges([specialRanges.classE]))).toBe(
      ConfigErrorCode.RANGE_TOO_WIDE,
    );
    expect(configErrorCode(() => ipRanges([specialRanges.multicast]))).toBe(
      ConfigErrorCode.RANGE_TOO_WIDE,
    );
    expect(configErrorCode(() => ipRanges([specialRanges.sixToFour]))).toBeUndefined();
  });

  it("count for RANGE_TOO_WIDE where a set trusts or bounds", () => {
    expect(configErrorCode(() => assertTrustable(specialRanges.classE))).toBe(
      ConfigErrorCode.RANGE_TOO_WIDE,
    );
    expect(configErrorCode(() => assertTrustable(specialRanges.documentation))).toBeUndefined();
    expect(configErrorCode(() => assertTrustable(ipRanges(["10.0.0.0/8"])))).toBeUndefined();
  });

  it("answer has without the check", () => {
    expect(specialRanges.classE.has(ip("240.0.0.1"))).toBe(true);
    expect(specialRanges.classE.has(ip("203.0.113.7"))).toBe(false);
  });
});
