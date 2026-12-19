import { describe, expect, it } from "vitest";
import { ConnectionKind, startConnection, unreadableInput } from "./input.js";
import { formatAddress } from "./ip-parse.js";

describe("the connection", () => {
  it("reads every form", () => {
    expect(startConnection({ kind: ConnectionKind.TCP, address: "203.0.113.7" })).toMatchObject({
      kind: "TCP",
    });
    expect(startConnection({ kind: ConnectionKind.UNIX_SOCKET })).toEqual({ kind: "UNIX_SOCKET" });
    expect(
      startConnection({
        kind: ConnectionKind.PROXY_PROTOCOL,
        address: "10.10.0.5",
        source: "203.0.113.7",
      }),
    ).toMatchObject({
      kind: "PROXY_PROTOCOL",
      source: "203.0.113.7",
    });
    expect(startConnection({ kind: ConnectionKind.PLATFORM, name: "aws-lambda" })).toEqual({
      kind: "PLATFORM",
      name: "aws-lambda",
      ip: undefined,
      treatAsStrong: undefined,
      forwardedFor: 0,
    });
    expect(
      startConnection({ kind: ConnectionKind.PLATFORM, name: "aws-lambda", forwardedFor: 2 }),
    ).toMatchObject({ forwardedFor: 2 });
    expect(
      startConnection({
        kind: ConnectionKind.PLATFORM,
        name: "aws-lambda",
        treatAsStrong: "only the function URL may invoke the function",
      }),
    ).toMatchObject({ treatAsStrong: "only the function URL may invoke the function" });
  });

  it("reads null and undefined as an absent address on every form", () => {
    expect(startConnection({ kind: ConnectionKind.TCP })).toEqual({ kind: "TCP", ip: undefined });
    expect(startConnection({ kind: ConnectionKind.TCP, address: null })).toEqual({
      kind: "TCP",
      ip: undefined,
    });
    expect(
      startConnection({
        kind: ConnectionKind.PROXY_PROTOCOL,
        address: null,
        source: "203.0.113.7",
      }),
    ).toMatchObject({
      ip: undefined,
    });
    expect(
      startConnection({ kind: ConnectionKind.PLATFORM, name: "aws-lambda", address: null }),
    ).toMatchObject({
      ip: undefined,
    });
  });

  it("drops the operating system's zone and unmaps a mapped peer", () => {
    const zoned = startConnection({ kind: ConnectionKind.TCP, address: "fe80::1%en0" });
    const mapped = startConnection({ kind: ConnectionKind.TCP, address: "::ffff:10.10.3.21" });
    expect(zoned.kind === "TCP" && zoned.ip !== undefined && formatAddress(zoned.ip)).toBe(
      "fe80::1",
    );
    expect(mapped.kind === "TCP" && mapped.ip !== undefined && formatAddress(mapped.ip)).toBe(
      "10.10.3.21",
    );
    const proxied = startConnection({
      kind: ConnectionKind.PROXY_PROTOCOL,
      address: "fe80::1%en0",
      source: "203.0.113.7",
    });
    expect(
      proxied.kind === "PROXY_PROTOCOL" && proxied.ip !== undefined && formatAddress(proxied.ip),
    ).toBe("fe80::1");
  });

  it.each([
    ["a bare string", "203.0.113.7"],
    ["null", null],
    ["an unknown kind", { kind: "tls", address: "203.0.113.7" }],
    ["a number as the address", { kind: ConnectionKind.TCP, address: 7 }],
    ["an address that does not parse", { kind: ConnectionKind.TCP, address: "not-an-address" }],
    ["an empty address", { kind: ConnectionKind.TCP, address: "" }],
    [
      "a PROXY connection without its source",
      { kind: ConnectionKind.PROXY_PROTOCOL, address: "10.0.0.1" },
    ],
    [
      "a platform start without its name",
      { kind: ConnectionKind.PLATFORM, address: "203.0.113.7" },
    ],
    [
      "a platform address that does not parse",
      { kind: ConnectionKind.PLATFORM, name: "x", address: "203.0.113.7:80" },
    ],
    [
      "a platform address with a zone",
      { kind: ConnectionKind.PLATFORM, name: "x", address: "fe80::1%en0" },
    ],
    [
      "a platform start with an empty treatAsStrong",
      { kind: ConnectionKind.PLATFORM, name: "x", treatAsStrong: "" },
    ],
    [
      "a platform start whose treatAsStrong is true, not a reason",
      { kind: ConnectionKind.PLATFORM, name: "x", treatAsStrong: true },
    ],
    [
      "a platform start whose treatAsStrong is an address",
      { kind: ConnectionKind.PLATFORM, name: "x", treatAsStrong: "203.0.113.7" },
    ],
    ...[-1, 1.5, "1", null].map((forwardedFor): [string, unknown] => [
      `a platform start whose forwardedFor is ${JSON.stringify(forwardedFor)}`,
      { kind: ConnectionKind.PLATFORM, name: "x", forwardedFor },
    ]),
    ["a hand-written unreadable form", { kind: ConnectionKind.UNREADABLE }],
  ])("treats %s as unreadable", (_, connection) => {
    expect(startConnection(connection)).toEqual({ kind: "UNREADABLE" });
  });

  it("gives the unreadable input from unreadableInput()", () => {
    const input = unreadableInput();
    expect(input.connection.kind).toBe("UNREADABLE");
    expect(startConnection(input.connection)).toEqual({ kind: "UNREADABLE" });
    expect(input.headers.get("anything")).toBeNull();
  });
});
