import { describe, expect, it } from "vitest";
import { formatAddress, parseAddress, parseIp } from "./ip-parse.js";

function canonical(
  text: string,
  options: Parameters<typeof parseAddress>[1] = {},
): string | undefined {
  const parsed = parseAddress(text, options);
  return parsed === undefined ? undefined : formatAddress(parsed);
}

describe("IPv4", () => {
  it.each([
    ["203.0.113.7", "203.0.113.7"],
    ["0.1.2.3", "0.1.2.3"],
    ["255.255.255.255", "255.255.255.255"],
    ["10.0.0.0", "10.0.0.0"],
  ])("reads %s", (text, expected) => {
    expect(canonical(text)).toBe(expected);
  });

  it.each([
    ["leading zero", "010.0.0.1"],
    ["hexadecimal", "0x7f.0.0.1"],
    ["short form", "127.1"],
    ["octet above 255", "256.1.1.1"],
    ["three parts", "1.2.3"],
    ["five parts", "1.2.3.4.5"],
    ["empty part", "1..2.3"],
    ["sign", "+1.2.3.4"],
  ])("refuses %s", (_, text) => {
    expect(parseAddress(text)).toBeUndefined();
  });
});

describe("IPv6", () => {
  it.each([
    ["2001:DB8::1", "2001:db8::1"],
    ["2001:0db8:0000:0000:0000:0000:0000:0001", "2001:db8::1"],
    ["2001:db8:0:0:1:0:0:1", "2001:db8::1:0:0:1"],
    ["2001:0:0:1:0:0:0:1", "2001:0:0:1::1"],
    ["2001:db8:0:1:1:1:1:1", "2001:db8:0:1:1:1:1:1"],
    ["::1", "::1"],
    ["1::", "1::"],
    ["1:2:3:4:5:6:7::", "1:2:3:4:5:6:7:0"],
    ["64:ff9b::203.0.113.7", "64:ff9b::cb00:7107"],
    ["64:ff9b:0:0:0:0:203.0.113.7", "64:ff9b::cb00:7107"],
    ["::1.2.3.4", "::102:304"],
    ["2a06:98c0:3600:0:0:0:0:103", "2a06:98c0:3600::103"],
  ])("reads %s as %s (RFC 5952)", (text, expected) => {
    expect(canonical(text)).toBe(expected);
  });

  it.each([
    ["nine groups", "1:2:3:4:5:6:7:8:9"],
    ["two double colons", "1::2::3"],
    ["triple colon", ":::"],
    ["five hex digits", "12345::"],
    ["IPv4 part not last", "1.2.3.4::"],
    ["IPv4 part followed by a group", "::1.2.3.4:5"],
    ["eight groups and a double colon", "1:2:3:4::5:6:7:8"],
    ["leading single colon", ":1:2:3:4:5:6:7"],
    ["trailing single colon", "1:2:3:4:5:6:7:"],
    ["brackets", "[2001:db8::1]"],
    ["seven groups without ::", "1:2:3:4:5:6:7"],
    ["bad embedded IPv4", "::ffff:010.0.0.1"],
  ])("refuses %s", (_, text) => {
    expect(parseAddress(text)).toBeUndefined();
  });

  it("unmaps an IPv4-mapped address by its bytes, first", () => {
    expect(canonical("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(canonical("::FFFF:cb00:7107")).toBe("203.0.113.7");
    expect(canonical("0:0:0:0:0:ffff:cb00:7107")).toBe("203.0.113.7");
    expect(canonical("2001:db8::ffff:cb00:7107")).toBe("2001:db8::ffff:cb00:7107");
    expect(canonical("::ff:cb00:7107")).toBe("::ff:cb00:7107");
    expect(canonical("::ff00:cb00:7107")).toBe("::ff00:cb00:7107");
  });

  it("refuses a mapped unspecified address after unmapping it", () => {
    expect(parseAddress("::ffff:0.0.0.0")).toBeUndefined();
  });
});

describe("the rules every value is read under", () => {
  it("refuses 0.0.0.0 and ::", () => {
    expect(parseAddress("0.0.0.0")).toBeUndefined();
    expect(parseAddress("::")).toBeUndefined();
    expect(parseAddress("0:0:0:0:0:0:0:0")).toBeUndefined();
  });

  it("trims spaces and tabs at either end and nothing else", () => {
    expect(canonical(" \t203.0.113.7\t ")).toBe("203.0.113.7");
    expect(parseAddress("203.0.113.7\n")).toBeUndefined();
    expect(parseAddress("\r203.0.113.7")).toBeUndefined();
    expect(parseAddress("203.0.113.7 ")).toBeUndefined();
    expect(parseAddress("203.0.\u0000113.7")).toBeUndefined();
    expect(parseAddress("203.0. 113.7")).toBeUndefined();
  });

  it.each(["", "unknown", "_hidden", "  ", "localhost", "*", "192.0.2.1 203.0.113.7"])(
    "refuses %j",
    (text) => {
      expect(parseAddress(text)).toBeUndefined();
    },
  );

  it("refuses a value longer than 64 characters, even one that trims to an address", () => {
    expect(parseAddress(`${" ".repeat(60)}203.0.113.7`)).toBeUndefined();
    expect(canonical(`${" ".repeat(53)}203.0.113.7`)).toBe("203.0.113.7");
  });

  it("refuses a port unless the read allows one, and then drops it", () => {
    expect(parseAddress("203.0.113.7:443")).toBeUndefined();
    expect(parseAddress("[2001:db8::1]:443")).toBeUndefined();
    expect(canonical("203.0.113.7:443", { allowPort: true })).toBe("203.0.113.7");
    expect(canonical("[2001:db8::1]:443", { allowPort: true })).toBe("2001:db8::1");
    expect(canonical("203.0.113.7", { allowPort: true })).toBe("203.0.113.7");
    expect(canonical("203.0.113.7:65535", { allowPort: true })).toBe("203.0.113.7");
    expect(parseAddress("203.0.113.7:65536", { allowPort: true })).toBeUndefined();
    expect(parseAddress("203.0.113.7:99999", { allowPort: true })).toBeUndefined();
    expect(parseAddress("203.0.113.7:", { allowPort: true })).toBeUndefined();
    expect(parseAddress("[2001:db8::1]", { allowPort: true })).toBeUndefined();
    expect(parseAddress("[2001:db8::1]:08", { allowPort: true })).toBeUndefined();
    expect(parseAddress("[2001:db8::1]-443", { allowPort: true })).toBeUndefined();
  });

  it.each([
    ["brackets around IPv4", "[203.0.113.7]:443"],
    ["IPv6 and a port without brackets, which reads as another address", "2001:db8::1:4653"],
  ])("refuses %s where a port is allowed", (_, text) => {
    expect(parseAddress(text, { allowPort: true })).toBeUndefined();
  });

  it.each(["2001:db8::1", "2001:db8::", "2001:db8:1:2:3:4:5:6", "2001:db8::1:46ab"])(
    "reads %s, which cannot end in a port, where one is allowed",
    (text) => {
      expect(canonical(text, { allowPort: true })).toBe(text);
    },
  );

  it("refuses a zone in a value and drops it from the connection's address only", () => {
    expect(parseAddress("fe80::1%eth0")).toBeUndefined();
    expect(canonical("fe80::1%eth0", { allowZone: true })).toBe("fe80::1");
    expect(canonical("fe80::1%büro", { allowZone: true })).toBe("fe80::1");
    expect(parseAddress("203.0.113.7%eth0", { allowZone: true })).toBeUndefined();
  });

  it("refuses anything that is not text", () => {
    expect(parseAddress(undefined)).toBeUndefined();
    expect(parseAddress(null)).toBeUndefined();
    expect(parseAddress(1234)).toBeUndefined();
  });
});

describe("parseIp", () => {
  it("returns the canonical form, or undefined", () => {
    expect(parseIp("2001:DB8:0::7")).toBe("2001:db8::7");
    expect(parseIp("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(parseIp("203.0.113.7:80")).toBeUndefined();
    expect(parseIp("nope")).toBeUndefined();
  });

  it("gives one text for one address, so results compare as strings", () => {
    expect(parseIp("2001:db8:0:0::1")).toBe(parseIp("2001:0DB8::0001"));
  });
});
