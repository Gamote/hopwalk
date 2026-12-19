import { describe, expect, it, vi } from "vitest";
import { ForwardedFor, HeaderSourceError, isToken, RequestHeaders, readSingle } from "./headers.js";
import { formatAddress } from "./ip-parse.js";

function addressOf(read: ReturnType<typeof readSingle>): string | undefined {
  return read.kind === "address" ? formatAddress(read.ip) : undefined;
}

describe("the get contract", () => {
  it("calls the app's get at most once per name, without regard to case", () => {
    const get = vi.fn((name: string) => (name === "x-real-ip" ? "203.0.113.7" : null));
    const headers = new RequestHeaders({ get });
    expect(headers.get("X-Real-IP")).toBe("203.0.113.7");
    expect(headers.get("x-real-ip")).toBe("203.0.113.7");
    expect(headers.view.get("x-REAL-ip")).toBe("203.0.113.7");
    expect(headers.get("missing")).toBeNull();
    expect(headers.get("Missing")).toBeNull();
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenNthCalledWith(1, "x-real-ip");
  });

  it("keeps a present empty value apart from an absent one", () => {
    const headers = new RequestHeaders(new Headers([["x-empty", ""]]));
    expect(headers.get("x-empty")).toBe("");
    expect(headers.get("x-absent")).toBeNull();
  });

  it("joins two lines as Fetch does", () => {
    const web = new Headers();
    web.append("cf-connecting-ip", "203.0.113.7");
    web.append("cf-connecting-ip", "198.51.100.9");
    expect(new RequestHeaders(web).get("cf-connecting-ip")).toBe("203.0.113.7, 198.51.100.9");
  });

  it("turns a throw from the app's get into a remembered failure, wherever it starts", () => {
    const headers = new RequestHeaders({
      get: () => {
        throw new Error("broken");
      },
    });
    expect(() => headers.view.get("a")).toThrow(HeaderSourceError);
    expect(headers.failure).toBeInstanceOf(HeaderSourceError);
    expect(() => headers.get("b")).toThrow(HeaderSourceError);
  });

  it("treats an answer that is neither a string nor null as a failure", () => {
    const headers = new RequestHeaders({ get: () => 42 });
    expect(() => headers.get("a")).toThrow(HeaderSourceError);
    expect(() => new RequestHeaders({ get: () => undefined }).get("a")).toThrow(HeaderSourceError);
    expect(() => new RequestHeaders({}).get("a")).toThrow(HeaderSourceError);
    expect(() => new RequestHeaders(null).get("a")).toThrow(HeaderSourceError);
  });
});

describe("a single-address header", () => {
  it("reads one value", () => {
    expect(addressOf(readSingle(" 203.0.113.7 "))).toBe("203.0.113.7");
  });

  it("is missing only when absent", () => {
    expect(readSingle(null).kind).toBe("missing");
    expect(readSingle("").kind).toBe("invalid");
  });

  it("refuses a comma, which is also what two lines become when joined (advisory class: a duplicated single-address header)", () => {
    expect(readSingle("203.0.113.7, 198.51.100.9").kind).toBe("duplicate");
    expect(readSingle("203.0.113.7,").kind).toBe("duplicate");
    expect(readSingle(", ").kind).toBe("duplicate");
  });

  it("drops a port only when allowed", () => {
    expect(readSingle("203.0.113.7:443").kind).toBe("invalid");
    expect(addressOf(readSingle("203.0.113.7:443", { allowPort: true }))).toBe("203.0.113.7");
  });
});

describe("X-Forwarded-For", () => {
  it("reads entries from the right", () => {
    const xff = new ForwardedFor("198.51.100.200, 203.0.113.7, 10.10.3.21");
    expect(addressOf(xff.read(0))).toBe("10.10.3.21");
    expect(addressOf(xff.read(1))).toBe("203.0.113.7");
    expect(addressOf(xff.read(2))).toBe("198.51.100.200");
    expect(xff.read(3).kind).toBe("missing");
  });

  it("counts an empty entry, invalid when reached", () => {
    const xff = new ForwardedFor("203.0.113.7, , 10.10.3.21");
    expect(xff.read(1).kind).toBe("invalid");
    expect(new ForwardedFor("").read(0).kind).toBe("invalid");
    expect(new ForwardedFor(null).read(0).kind).toBe("missing");
  });

  it("never parses entries left of what is read (advisory class: a malformed entry mid-list)", () => {
    const huge = "x".repeat(8000);
    const xff = new ForwardedFor(`${huge}, not-an-address, 203.0.113.7`);
    expect(addressOf(xff.read(0))).toBe("203.0.113.7");
    expect(xff.read(1).kind).toBe("invalid");
    expect(xff.read(2)).toEqual({ kind: "invalid", length: 8000 });
  });

  it("refuses an entry longer than 64 characters when it is reached", () => {
    expect(new ForwardedFor(`${" ".repeat(60)}203.0.113.7`).read(0).kind).toBe("invalid");
  });
});

describe("names", () => {
  it("takes ASCII HTTP tokens only", () => {
    expect(isToken("x-web-visitor-ip")).toBe(true);
    expect(isToken("origin.pull_1")).toBe(true);
    expect(isToken("")).toBe(false);
    expect(isToken("rf visitor")).toBe(false);
    expect(isToken("x-web-visitor-ip:")).toBe(false);
    expect(isToken("é")).toBe(false);
    expect(isToken(42)).toBe(false);
  });
});

describe("X-Forwarded-For with a leading comma", () => {
  it("runs out of entries after the empty one before the comma", () => {
    const leading = new ForwardedFor(",203.0.113.7");
    expect(addressOf(leading.read(0))).toBe("203.0.113.7");
    expect(leading.read(1).kind).toBe("invalid");
    expect(leading.read(2).kind).toBe("missing");
    const comma = new ForwardedFor(",");
    expect(comma.read(0).kind).toBe("invalid");
    expect(comma.read(1).kind).toBe("invalid");
    expect(comma.read(2).kind).toBe("missing");
  });
});
