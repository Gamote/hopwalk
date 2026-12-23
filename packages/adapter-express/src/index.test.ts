import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { type NodeRequestLike, nodeInput } from "@hopwalk/adapter-node";
import express from "express";
import {
  ConnectionKind,
  credential,
  Hopwalk,
  type HopwalkInput,
  ipRanges,
  proxy,
  requestType,
} from "hopwalk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { rawRequests } from "../test/sockets.js";
import { expressAdapter } from "./index.js";

// Its types are those of `express`.
const express4: typeof express = createRequire(import.meta.url)("express-4");
const versions = [
  ["Express 5", express],
  ["Express 4", express4],
] as const;

const loadBalancer = proxy({
  name: "load-balancer",
  trust: ipRanges(["10.10.0.0/16"], { exclusive: "the firewall lets only the load balancer in" }),
  reads: { forwardedFor: 1 },
  healthCheck: { userAgent: "Health-Check/1" },
});
const cdn = proxy({ name: "cdn", trust: ["172.64.0.0/13"], reads: { header: "x-cdn-client" } });
const web = proxy({
  name: "web",
  trust: credential("token", (input) => input.headers.get("authorization") === "Bearer s"),
  reads: { header: "x-web-visitor-ip" },
  required: false,
});
const chain = (onWarning?: (warning: { code: string }) => void) =>
  new Hopwalk({
    proxies: [loadBalancer, cdn, web],
    onWarning,
  });
/** Behind the load balancer every request's peer is a node; a test gives the node's address through `input`. */
const fromLoadBalancer = (req: Parameters<typeof nodeInput>[0]): HopwalkInput => ({
  ...nodeInput(req),
  connection: { kind: ConnectionKind.TCP, address: "10.10.3.21" },
});
const cdnLines = ["X-Forwarded-For: 203.0.113.7, 172.68.4.9", "X-CDN-Client: 203.0.113.7"];

async function listen(app: express.Express): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () =>
      resolve({
        port: (server.address() as AddressInfo).port,
        close: () => new Promise((done) => server.close(() => done())),
      }),
    );
  });
}

describe.each(versions)("expressAdapter on a real server with %s", (_, express) => {
  const onWarning = vi.fn();
  const app = express();
  const adapter = expressAdapter(chain(onWarning), { input: fromLoadBalancer });
  app.use(adapter);
  app.get("/who", (req, res) => {
    const who = adapter.resolve(req);
    res.json({ ...who.logFields(), same: adapter.resolve(req) === who });
  });
  let server: Awaited<ReturnType<typeof listen>>;
  beforeAll(async () => {
    server = await listen(app);
  });
  afterAll(() => server.close());

  it("resolves a request through the chain and gives the same result on every read", async () => {
    const [body] = await rawRequests(server.port, [cdnLines]);
    expect(JSON.parse(body)).toMatchObject({
      clientIp: "203.0.113.7",
      clientVia: "cdn",
      fullyTrusted: true,
      same: true,
    });
  });

  it("reads two lines of a single-address header as one value with a comma: DUPLICATE_HEADER, REPORT_INVALID", async () => {
    const [body] = await rawRequests(server.port, [
      [
        "X-Forwarded-For: 203.0.113.7, 172.68.4.9",
        "X-CDN-Client: 203.0.113.7",
        "X-CDN-Client: 198.51.100.9",
      ],
    ]);
    expect(JSON.parse(body)).not.toHaveProperty("clientIp");
    expect(JSON.parse(body)).toMatchObject({
      stoppedAt: { proxy: "cdn", reason: "REPORT_INVALID" },
      anomalies: ["DUPLICATE_HEADER", "REPORT_INVALID"],
    });
  });

  it("joins two lines of X-Forwarded-For in order", async () => {
    const [body] = await rawRequests(server.port, [
      [
        "X-Forwarded-For: 198.51.100.200",
        "X-Forwarded-For: 203.0.113.7, 172.68.4.9",
        "X-CDN-Client: 203.0.113.7",
      ],
    ]);
    expect(JSON.parse(body)).toMatchObject({ clientIp: "203.0.113.7", anomalies: [] });
  });

  it("gives one result per request on one keep-alive connection", async () => {
    const bodies = await rawRequests(server.port, [
      cdnLines,
      ["X-Forwarded-For: 198.51.100.9, 172.68.4.9", "X-CDN-Client: 198.51.100.9"],
    ]);
    expect(bodies.map((body) => JSON.parse(body).clientIp)).toEqual([
      "203.0.113.7",
      "198.51.100.9",
    ]);
  });

  it("believes the web with its token, and reads Authorization from the raw lines", async () => {
    const [body] = await rawRequests(server.port, [
      [...cdnLines, "Authorization: Bearer s", "X-Web-Visitor-IP: 198.51.100.4"],
    ]);
    expect(JSON.parse(body)).toMatchObject({
      clientIp: "198.51.100.4",
      clientVia: "web",
    });
    const [twoLines] = await rawRequests(server.port, [
      [
        ...cdnLines,
        "Authorization: Bearer s",
        "Authorization: Bearer x",
        "X-Web-Visitor-IP: 198.51.100.4",
      ],
    ]);
    expect(JSON.parse(twoLines)).toMatchObject({
      clientIp: "203.0.113.7",
      anomalies: ["HEADER_WITHOUT_ITS_PROXY"],
    });
  });

  it("has warned about nothing", () => {
    expect(onWarning).not.toHaveBeenCalled();
  });
});

describe.each(versions)("req.protocol with %s", (_, express) => {
  const front = (protocol?: string) =>
    new Hopwalk({
      proxies: [
        proxy({ name: "front", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1, protocol } }),
      ],
    });
  const viaFront = (protocol?: string) =>
    expressAdapter(front(protocol), { input: fromLoadBalancer });
  const lines = [
    "X-Forwarded-For: 203.0.113.7",
    "X-Forwarded-Proto: https",
    "X-Real-Protocol: http",
  ];
  const around = (req: Parameters<typeof nodeInput>[0]): HopwalkInput => ({
    ...nodeInput(req),
    connection: { kind: ConnectionKind.TCP, address: "198.51.100.9" },
  });

  const put =
    (descriptor: PropertyDescriptor): express.RequestHandler =>
    (req, _res, next) => {
      Object.defineProperty(req, "protocol", descriptor);
      next();
    };

  it.each<[string, "http" | "https", readonly express.RequestHandler[], unknown?]>([
    ["what the proxy says", "https", [viaFront("x-forwarded-proto")]],
    [
      "the app's own connection around the proxy",
      "http",
      [expressAdapter(front("x-forwarded-proto"), { input: around })],
    ],
    ["Express's own when no proxy says it", "http", [viaFront()]],
    ["Express's own with trust proxy on", "https", [viaFront()], "loopback"],
    [
      "what the proxy says also with trust proxy on",
      "http",
      [viaFront("x-real-protocol")],
      "loopback",
    ],
    ["Express's own when the proxy didn't say it", "http", [viaFront("x-scheme")]],
    [
      "that of the first of two adapters",
      "https",
      [viaFront("x-forwarded-proto"), viaFront("x-real-protocol")],
    ],
    [
      "what the app put there before the adapter, when no proxy says it",
      "https",
      [put({ configurable: true, value: "https" }), viaFront()],
    ],
    [
      "what a getter of the app says, when no proxy says it",
      "https",
      [put({ configurable: true, get: () => "https" }), viaFront()],
    ],
    [
      "what the proxy says also when the app put something there",
      "https",
      [put({ configurable: true, value: "http" }), viaFront("x-forwarded-proto")],
    ],
    [
      "the app's own when it can't be replaced",
      "http",
      [put({ value: "http" }), viaFront("x-forwarded-proto")],
    ],
  ])("is %s", async (_, protocol, adapters, trustProxy) => {
    const app = express();
    const inner = express();
    app.set("trust proxy", trustProxy ?? false);
    inner.set("trust proxy", trustProxy ?? false);
    app.use(...(adapters as express.RequestHandler[]));
    app.use(inner);
    inner.get("/who", (req, res) => {
      res.json({ protocol: req.protocol, secure: req.secure });
    });
    const server = await listen(app);
    const [body] = await rawRequests(server.port, [lines]);
    await server.close();
    expect(JSON.parse(body)).toEqual({ protocol, secure: protocol === "https" });
  });
});

it("leaves req.protocol open to the app, which can put its own there", async () => {
  const app = express();
  app.use(expressAdapter(chain(), { input: fromLoadBalancer }), (req, _res, next) => {
    Object.defineProperty(req, "protocol", { value: "https" });
    next();
  });
  app.get("/who", (req, res) => {
    res.json(req.secure);
  });
  const server = await listen(app);
  const [body] = await rawRequests(server.port, [cdnLines]);
  await server.close();
  expect(body).toBe("true");
});

describe.each(versions)("allowOnly and allowAllExcept with %s", (version, express) => {
  const settings = (onWarning?: () => void) =>
    expressAdapter(new Hopwalk({ proxies: [loadBalancer], onWarning }), {
      input: fromLoadBalancer,
    });
  const from = (ip: string) => [`X-Forwarded-For: ${ip}`];

  it.each<[string, (reason: string) => string]>([
    ["production", () => "Forbidden"],
    ["development", (reason) => `AccessRefusedError: Forbidden (${reason})`],
  ])(
    "end a request before the route with a 403 in %s, which never names the address",
    async (env, page) => {
      const onWarning = vi.fn();
      const printed = vi.spyOn(console, "error").mockImplementation(() => {});
      const app = express();
      app.set("env", env);
      const adapter = settings(onWarning);
      app.use(adapter, adapter.allowAllExcept(["203.0.113.0/24"]));
      app.use("/admin", adapter.allowOnly(["198.51.100.0/24"]));
      app.use((_req, res) => {
        res.send("in");
      });
      const server = await listen(app);
      const ask = async (path: string, ip: string) => {
        const response = await fetch(`http://127.0.0.1:${server.port}${path}`, {
          headers: { "x-forwarded-for": ip },
        });
        return [response.status, await response.text()];
      };
      const inside = [await ask("/admin", "198.51.100.7"), await ask("/", "192.0.2.1")];
      const refused = [await ask("/admin", "192.0.2.1"), await ask("/", "203.0.113.7")];
      await server.close();
      // Express prints an error after it has answered.
      await vi.waitFor(() => expect(printed).toHaveBeenCalledTimes(2));
      const errors = printed.mock.calls.map(([error]) => error);
      printed.mockRestore();
      expect(inside).toEqual([
        [200, "in"],
        [200, "in"],
      ]);
      expect(refused.map(([status]) => status)).toEqual([403, 403]);
      for (const [index, reason] of ["NOT_IN_LIST", "BLOCKED"].entries())
        expect(refused[index]?.[1]).toContain(`<pre>${page(reason)}</pre>`);
      expect(refused.join()).not.toMatch(/192\.0\.2\.1|203\.0\.113\.7/);
      expect(errors).toMatchObject(
        version === "Express 4" // which prints only the text of an error
          ? [expect.stringContaining("(NOT_IN_LIST)"), expect.stringContaining("(BLOCKED)")]
          : [
              { reason: "NOT_IN_LIST", clientIp: "192.0.2.1" },
              { reason: "BLOCKED", clientIp: "203.0.113.7" },
            ],
      );
      expect(onWarning).not.toHaveBeenCalled();
    },
  );

  it("give the app's own error handler the status and the reason", async () => {
    const app = express();
    const adapter = settings();
    app.use(adapter, adapter.allowOnly(["198.51.100.0/24"]));
    app.use(((error, _req, res, _next) => {
      res.json([error.statusCode, error.reason]);
    }) satisfies express.ErrorRequestHandler);
    const server = await listen(app);
    const [body] = await rawRequests(server.port, [from("192.0.2.1")]);
    await server.close();
    expect(body).toBe('[403,"NOT_IN_LIST"]');
  });

  it("end in a 403 when the app's own error handler reads only `status`", async () => {
    const app = express();
    const adapter = settings();
    app.use(adapter, adapter.allowOnly(["198.51.100.0/24"]));
    app.use(((error, _req, res, _next) => {
      res.status(error.status || 500).send(error.message);
    }) satisfies express.ErrorRequestHandler);
    const server = await listen(app);
    const response = await fetch(`http://127.0.0.1:${server.port}/`, {
      headers: { "x-forwarded-for": "192.0.2.1" },
    });
    const answer = [response.status, await response.text()];
    await server.close();
    expect(answer).toEqual([403, "Forbidden"]);
  });
});

describe("expressAdapter registered after the routes", () => {
  it("builds the results late and warns once", async () => {
    const onWarning = vi.fn();
    const app = express();
    const holder: { adapter?: { resolve(req: express.Request): { logFields(): unknown } } } = {};
    app.get("/who", (req, res) => {
      res.json(holder.adapter?.resolve(req).logFields());
    });
    const adapter = expressAdapter(chain(onWarning), { input: fromLoadBalancer });
    holder.adapter = adapter;
    app.use(adapter);
    const server = await listen(app);
    const bodies = await rawRequests(server.port, [cdnLines, cdnLines]);
    await server.close();
    expect(bodies.map((body) => JSON.parse(body).clientIp)).toEqual(["203.0.113.7", "203.0.113.7"]);
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "ADAPTER_REGISTERED_LATE",
    ]);
  });
});

describe.each(versions)("the adapter's warnings and options with %s", (_, express) => {
  it("warns on the first request when Express trusts every proxy", async () => {
    const onWarning = vi.fn();
    const app = express();
    app.set("trust proxy", true);
    const adapter = expressAdapter(chain(onWarning), { input: fromLoadBalancer });
    app.use(adapter);
    app.get("/who", (req, res) => res.json(adapter.resolve(req).logFields()));
    const server = await listen(app);
    await rawRequests(server.port, [cdnLines, cdnLines]);
    await server.close();
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "FRAMEWORK_TRUSTS_EVERY_PROXY",
    ]);
  });

  it.each<[unknown, readonly string[]]>([
    [1, ["FRAMEWORK_COUNTS_PROXIES"]],
    [2, ["FRAMEWORK_COUNTS_PROXIES"]],
    [0, []],
    [false, []],
    ["loopback", []],
    [["10.10.0.0/16"], []],
  ])("warns once when Express counts proxies: trust proxy %j", async (setting, codes) => {
    const onWarning = vi.fn();
    const app = express();
    app.set("trust proxy", setting);
    const adapter = expressAdapter(chain(onWarning), { input: fromLoadBalancer });
    app.use(adapter);
    app.get("/who", (req, res) => res.json(adapter.resolve(req).logFields()));
    const server = await listen(app);
    await rawRequests(server.port, [cdnLines, cdnLines]);
    await server.close();
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual(codes);
  });

  it.each<[unknown, string]>([
    [true, "FRAMEWORK_TRUSTS_EVERY_PROXY"],
    [1, "FRAMEWORK_COUNTS_PROXIES"],
  ])("warns about trust proxy %j also when a WebSocket came first", async (setting, code) => {
    const onWarning = vi.fn();
    const app = express();
    app.set("trust proxy", setting);
    const adapter = expressAdapter(chain(onWarning), { input: fromLoadBalancer });
    app.use(adapter);
    app.get("/who", (req, res) => res.json(adapter.resolve(req).logFields()));
    const http = createServer(app).listen(0, "127.0.0.1");
    await once(http, "listening");
    http.on("upgrade", (req, socket) => {
      const { client } = adapter.resolve(req);
      socket.end(`HTTP/1.1 403 Forbidden\r\nContent-Length: 11\r\n\r\n${client?.ip}`);
    });
    const { port } = http.address() as AddressInfo;
    const websocket = ["Upgrade: websocket", "Connection: Upgrade", ...cdnLines];
    expect(await rawRequests(port, [websocket])).toEqual(["203.0.113.7"]);
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "ADAPTER_REGISTERED_LATE",
    ]);
    await rawRequests(port, [cdnLines, cdnLines]);
    http.close();
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "ADAPTER_REGISTERED_LATE",
      code,
    ]);
  });

  it("gives INTERNAL_ERROR, never a failed request, when the input option throws", async () => {
    const app = express();
    const adapter = expressAdapter(chain(), {
      input: () => {
        throw new Error("broken");
      },
    });
    app.use(adapter);
    app.get("/who", (req, res) => res.json(adapter.resolve(req).logFields()));
    const server = await listen(app);
    const [body] = await rawRequests(server.port, [cdnLines]);
    await server.close();
    expect(JSON.parse(body)).not.toHaveProperty("clientIp");
    expect(JSON.parse(body)).toMatchObject({
      stoppedAt: { proxy: "connection", reason: "INTERNAL_ERROR" },
      anomalies: ["INTERNAL_ERROR"],
    });
  });

  it("passes a PROXY protocol connection through the input option", async () => {
    const nlb = new Hopwalk({
      proxies: [proxy({ name: "nlb", trust: ["127.0.0.0/8"], reads: { proxyProtocol: true } })],
    });
    const app = express();
    const adapter = expressAdapter(nlb, {
      input: (req) => ({
        connection: {
          kind: ConnectionKind.PROXY_PROTOCOL,
          address: req.socket.remoteAddress,
          source: "203.0.113.7",
        },
        headers: nodeInput(req).headers,
      }),
    });
    app.use(adapter);
    app.get("/who", (req, res) => res.json(adapter.resolve(req).logFields()));
    const server = await listen(app);
    const [body] = await rawRequests(server.port, [[]]);
    await server.close();
    expect(JSON.parse(body)).toMatchObject({ clientIp: "203.0.113.7", clientVia: "nlb" });
  });

  it("passes Express's request as input.request only when the settings declare requestType", async () => {
    const seen: unknown[] = [];
    const typed = proxy({
      name: "web",
      trust: credential("token", (input: HopwalkInput<express.Request>) => {
        seen.push(
          typeof input.request?.get === "function" ? input.request.get("x-marker") : "no request",
        );
        return false;
      }),
      reads: { header: "x-web-visitor-ip" },
    });
    const plain = proxy({
      name: "web",
      trust: credential("token", (input) => {
        seen.push("request" in input ? "request" : "no request");
        return false;
      }),
      reads: { header: "x-web-visitor-ip" },
    });
    const serve = async (adapter: {
      (req: NodeRequestLike, res: unknown, next: (error?: unknown) => void): void;
      resolve(req: express.Request): { logFields(): unknown };
    }) => {
      const app = express();
      app.use(adapter);
      app.get("/who", (req, res) => res.json(adapter.resolve(req).logFields()));
      const server = await listen(app);
      await rawRequests(server.port, [["X-Marker: from-express"]]);
      await server.close();
    };
    const withType = new Hopwalk({
      proxies: [typed],
      requestType: requestType<express.Request>(),
    });
    await serve(expressAdapter(withType));
    const withoutType = new Hopwalk({ proxies: [plain] });
    await serve(expressAdapter(withoutType));
    expect(seen).toEqual(["from-express", "no request"]);
  });
});

describe("route tests with the real checks", () => {
  it("believe a server that sends the test token, and no other", async () => {
    const onWarning = vi.fn();
    const app = express();
    const adapter = expressAdapter(chain(onWarning), { input: fromLoadBalancer });
    app.use(adapter);
    app.get("/who", (req, res) => res.json(adapter.resolve(req).logFields()));
    const server = await listen(app);
    const [signed, unsigned] = await rawRequests(server.port, [
      [...cdnLines, "Authorization: Bearer s", "X-Web-Visitor-IP: 198.51.100.4"],
      [...cdnLines, "Authorization: Bearer x", "X-Web-Visitor-IP: 198.51.100.4"],
    ]);
    await server.close();
    expect(JSON.parse(signed)).toMatchObject({ clientIp: "198.51.100.4", clientVia: "web" });
    expect(JSON.parse(unsigned)).toMatchObject({
      clientIp: "203.0.113.7",
      clientVia: "cdn",
    });
    expect(onWarning).not.toHaveBeenCalled();
  });
});

describe("expressAdapter", () => {
  it("takes only a Hopwalk", () => {
    expect(() => expressAdapter({} as never)).toThrow(TypeError);
  });
});

describe("resolve() never throws", () => {
  it("returns an INTERNAL_ERROR result for a value that is not a request", () => {
    const forApp = expressAdapter(chain());
    for (const value of [undefined, null, "x", 7]) {
      const who = forApp.resolve(value as never);
      expect(who.client).toBeUndefined();
      expect(who.anomalies.map((anomaly) => anomaly.code)).toEqual(["INTERNAL_ERROR"]);
    }
  });

  it("returns an INTERNAL_ERROR result when the input option returns an object that cannot be copied", () => {
    const typed = new Hopwalk({ requestType: requestType<express.Request>() });
    const forApp = expressAdapter(typed, {
      input: () =>
        new Proxy({} as HopwalkInput, {
          ownKeys() {
            throw new Error("hostile");
          },
        }),
    });
    const req = { socket: { remoteAddress: "203.0.113.7" }, rawHeaders: [] };
    expect(forApp.resolve(req as never).anomalies.map((anomaly) => anomaly.code)).toEqual([
      "INTERNAL_ERROR",
    ]);
  });

  it("refuses at start anything but a Hopwalk instance, an instance from another copy included", () => {
    const lookalike = Object.create(Hopwalk.prototype) as Hopwalk<[]>;
    expect(() => expressAdapter(lookalike)).toThrow(TypeError);
    expect(() => expressAdapter(lookalike)).toThrow(
      "hopwalk: createAdapter takes a Hopwalk instance",
    );
  });
});

describe("the warning for a framework that trusts every proxy", () => {
  it("also counts a trust function", async () => {
    const onWarning = vi.fn();
    const app = express();
    app.set("trust proxy", () => true);
    const adapter = expressAdapter(chain(onWarning), { input: fromLoadBalancer });
    app.use(adapter);
    app.get("/who", (req, res) => res.json(adapter.resolve(req).logFields()));
    const server = await listen(app);
    await rawRequests(server.port, [cdnLines]);
    await server.close();
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "FRAMEWORK_TRUSTS_EVERY_PROXY",
    ]);
  });
});
