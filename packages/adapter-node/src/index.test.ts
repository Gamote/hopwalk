import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import Fastify from "fastify";
import {
  credential,
  exclusiveConnection,
  Hopwalk,
  type HopwalkInput,
  ipRanges,
  proxy,
} from "hopwalk";
import { afterAll, describe, expect, it, vi } from "vitest";
import { nodeInput } from "./index.js";

const dir = mkdtempSync(path.join(tmpdir(), "hopwalk-node-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function serve(
  handler: (req: http.IncomingMessage, server: http.Server) => unknown,
): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(handler(req, server)));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

/** Sends raw request bytes, so a test can send two lines of one header, and returns the body. */
function rawRequest(
  target: { port: number } | { path: string },
  lines: readonly string[],
): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket =
      "port" in target ? net.connect(target.port, "127.0.0.1") : net.connect(target.path);
    let data = "";
    socket.on("data", (chunk) => {
      data += chunk;
    });
    socket.on("end", () => resolve(data.slice(data.indexOf("\r\n\r\n") + 4)));
    socket.on("error", reject);
    socket.write(
      `${["GET / HTTP/1.1", "Host: localhost", "Connection: close", ...lines].join("\r\n")}\r\n\r\n`,
    );
  });
}

function describeInput(input: HopwalkInput, names: readonly string[]) {
  return {
    connection: input.connection,
    headers: Object.fromEntries(names.map((name) => [name, input.headers.get(name)])),
  };
}

describe("nodeInput on a real socket", () => {
  it("gives the TCP peer and every line of a header joined in order", async () => {
    const server = await serve((req) =>
      describeInput(nodeInput(req), ["x-test", "user-agent", "absent", "x-empty"]),
    );
    const { port } = server.address() as net.AddressInfo;
    const body = await rawRequest({ port }, [
      "X-Test: a",
      "User-Agent: one",
      "x-test: b",
      "User-Agent: two",
      "X-Empty: ",
    ]);
    server.close();
    expect(JSON.parse(body)).toEqual({
      connection: { kind: "TCP", address: "127.0.0.1" },
      headers: { "x-test": "a, b", "user-agent": "one, two", absent: null, "x-empty": "" },
    });
  });

  it.each([
    ["HTTP/2", { ":authority": "shop.example" }, "shop.example"],
    ["HTTP/2, with Host in its place", { host: "shop.example" }, "shop.example"],
    ["both, the same", { ":authority": "shop.example", host: "shop.example" }, "shop.example"],
    [
      "both, and they disagree",
      { ":authority": "shop.example", host: "evil.example" },
      "shop.example, evil.example",
    ],
  ])("gives the name of the site as Host: %s", async (_, sent, expected) => {
    const server = http2.createServer((req, res) => {
      const { headers, connection } = nodeInput(req);
      res.end(JSON.stringify([headers.get("Host"), connection]));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const client = http2.connect(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}`);
    const body = await text(client.request({ ":path": "/", ...sent }));
    client.close();
    server.close();
    expect(JSON.parse(body)).toEqual([expected, { kind: "TCP", address: "127.0.0.1" }]);
  });

  it("leaves out a trailer, which a visitor sends after the body and no proxy checks", async () => {
    const server = http.createServer(async (req, res) => {
      req.resume();
      await once(req, "end");
      const header = nodeInput(req).headers.get("x-forwarded-for");
      res.end(JSON.stringify({ header, trailers: req.rawTrailers }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as net.AddressInfo;
    const body = await rawRequest({ port }, [
      "Transfer-Encoding: chunked",
      "",
      "0",
      "X-Forwarded-For: 192.0.2.1",
    ]);
    server.close();
    expect(JSON.parse(body)).toEqual({ header: null, trailers: ["X-Forwarded-For", "192.0.2.1"] });
  });

  it("gives the protocol of this connection, whatever a header claims", async () => {
    const server = await serve((req) => {
      const { remoteAddress } = req.socket;
      const encrypted = { rawHeaders: req.rawHeaders, socket: { remoteAddress, encrypted: true } };
      return [nodeInput(req).protocol, nodeInput(encrypted).protocol];
    });
    const { port } = server.address() as net.AddressInfo;
    const body = await rawRequest({ port }, ["X-Forwarded-Proto: ftp"]);
    server.close();
    expect(JSON.parse(body)).toEqual(["http", "https"]);
  });

  it("gives a Unix socket when the server that received the request listens on one", async () => {
    const socketPath = path.join(dir, "unix.sock");
    const server = http.createServer((req, res) =>
      res.end(JSON.stringify(nodeInput(req).connection)),
    );
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    const body = await rawRequest({ path: socketPath }, []);
    server.close();
    expect(JSON.parse(body)).toEqual({ kind: "UNIX_SOCKET" });
  });

  it("gives TCP with the peer after server.close() while the peer is still connected", async () => {
    const server = await serve((req, current) => {
      current.close();
      return nodeInput(req).connection;
    });
    const { port } = server.address() as net.AddressInfo;
    const body = await rawRequest({ port }, []);
    expect(JSON.parse(body)).toEqual({ kind: "TCP", address: "127.0.0.1" });
  });

  it("gives TCP with the peer under Fastify inject", async () => {
    const app = Fastify();
    app.get("/", (request) => nodeInput(request.raw).connection);
    const response = await app.inject({ method: "GET", url: "/" });
    await app.close();
    expect(response.json()).toEqual({ kind: "TCP", address: "127.0.0.1" });
  });

  it("gives TCP without an address for a Unix socket handed over as a file descriptor, so it fails closed", async () => {
    const bound = path.join(dir, "inherited.sock");
    const served = path.join(dir, "inherited-served.sock");
    const child = path.join(dir, "child.mjs");
    // Node runs our TypeScript by itself; the hook is needed because our imports end in `.js`.
    writeFileSync(
      child,
      [
        `import http from "node:http";`,
        `import { registerHooks } from "node:module";`,
        `registerHooks({ resolve: (name, context, next) => next(name.replace(/\\.js$/, ".ts"), context) });`,
        `const { nodeInput } = await import(${JSON.stringify(path.join(import.meta.dirname, "index.ts"))});`,
        `const server = http.createServer((req, res) => res.end(JSON.stringify(nodeInput(req).connection)));`,
        `server.listen({ fd: 3 }, () => process.send?.("listening"));`,
      ].join("\n"),
    );
    const original = net.createServer();
    await new Promise<void>((resolve) => original.listen(bound, resolve));
    const fd = (original as unknown as { _handle: { fd: number } })._handle.fd;
    const worker = spawn(process.execPath, ["--conditions=development", child], {
      stdio: ["ignore", "inherit", "inherit", fd, "ipc"],
    });
    try {
      await new Promise<void>((resolve, reject) => {
        worker.once("message", () => resolve());
        worker.once("exit", (code) => reject(new Error(`the child exited with ${code}`)));
      });
      // The child serves on its copy of the descriptor; the parent stops listening without removing it.
      renameSync(bound, served);
      await new Promise<void>((resolve) => original.close(() => resolve()));
      const body = await rawRequest({ path: served }, []);
      expect(JSON.parse(body)).toEqual({ kind: "TCP" });
    } finally {
      worker.kill();
    }
  }, 20_000);
});

describe("nodeInput never throws", () => {
  it.each([
    ["no socket", { rawHeaders: [] }],
    ["a socket that is not an object", { socket: "x", rawHeaders: [] }],
    [
      "raw headers that are not a list",
      { socket: { remoteAddress: "127.0.0.1" }, rawHeaders: "x" },
    ],
    [
      "raw headers that are not text",
      { socket: { remoteAddress: "127.0.0.1" }, rawHeaders: ["a", 1] },
    ],
    ["a request that is not an object", undefined],
  ])("gives the unreadable input for %s", (_, req) => {
    expect(nodeInput(req as never).connection.kind).toBe("UNREADABLE");
  });

  it("gives the unreadable input when reading the request throws", () => {
    const req = {
      get socket(): never {
        throw new Error("gone");
      },
      rawHeaders: [],
    };
    expect(nodeInput(req).connection.kind).toBe("UNREADABLE");
  });

  it("reads a server whose address() throws as TCP, never a Unix socket", () => {
    const server = {
      address(): never {
        throw new Error("closed");
      },
    };
    expect(
      nodeInput({
        socket: Object.assign({ remoteAddress: "10.10.3.21" }, { server }),
        rawHeaders: [],
      }).connection,
    ).toEqual({
      kind: "TCP",
      address: "10.10.3.21",
    });
  });

  it("gives TCP without an address when the client left", () => {
    expect(nodeInput({ socket: { remoteAddress: undefined }, rawHeaders: [] }).connection).toEqual({
      kind: "TCP",
    });
  });
});

describe("a request that a framework makes up inside the app, whose address is empty", () => {
  const madeUp = (...rawHeaders: string[]) => ({ socket: { remoteAddress: "" }, rawHeaders });
  const settings = { name: "nginx", reads: { forwardedFor: 1 }, edge: true } as const;
  const bySecret = proxy({
    ...settings,
    trust: credential("secret", (input) => input.headers.get("x-secret") === "right"),
  });
  const byList = proxy({
    ...settings,
    trust: ipRanges(["10.10.0.0/16"], { exclusive: "only the proxy is in this network" }),
  });
  const byPromise = proxy({ ...settings, trust: exclusiveConnection("only nginx") });
  const forwarded = ["X-Forwarded-For", "198.51.100.7, 203.0.113.9"];

  it.each<[string, typeof bySecret, string[], string | undefined, string | undefined]>([
    ["the right secret", bySecret, ["X-Secret", "right"], "203.0.113.9", undefined],
    ["a wrong secret", bySecret, ["X-Secret", "wrong"], undefined, "NO_CONNECTION"],
    ["no secret", bySecret, [], undefined, "NO_CONNECTION"],
    ["a list of addresses", byList, [], undefined, "NO_CONNECTION"],
    ["exclusiveConnection", byPromise, [], undefined, "NO_CONNECTION"],
  ])("has a visitor only when the proxy proves itself: %s", (_, nginx, headers, ip, reason) => {
    const onWarning = vi.fn();
    const result = new Hopwalk({ proxies: [nginx], onWarning }).resolve(
      nodeInput(madeUp(...forwarded, ...headers)),
    );
    expect(result.visitor?.ip).toBe(ip);
    expect(result.visitor?.assurance).toBe(ip && "STRONG");
    expect(result.stoppedAt?.reason).toBe(reason);
    expect(onWarning).not.toHaveBeenCalled();
  });

  it.each([" ", "localhost", "10.10.3.21:80"])("leaves any other text as it is: %j", (address) => {
    expect(nodeInput({ socket: { remoteAddress: address }, rawHeaders: [] }).connection).toEqual({
      kind: "TCP",
      address,
    });
  });
});
