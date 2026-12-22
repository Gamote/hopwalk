import { request as httpRequest, type IncomingMessage } from "node:http";
import { text } from "node:stream/consumers";
import { nodeInput } from "@hopwalk/adapter-node";
import StableFastify, { type FastifyReply, type FastifyRequest } from "fastify";
import NextFastify from "fastify-next";
import {
  AccessRefusedError,
  ConnectionKind,
  credential,
  Hopwalk,
  type HopwalkInput,
  ipRanges,
  proxy,
  requestType,
} from "hopwalk";
import { describe, expect, it, vi } from "vitest";
import { fastifyAdapter } from "./index.js";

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
const fromLoadBalancer = (raw: Parameters<typeof nodeInput>[0]): HopwalkInput => ({
  ...nodeInput(raw),
  connection: { kind: ConnectionKind.TCP, address: "10.10.3.21" },
});
const viaCdn = {
  "x-forwarded-for": "203.0.113.7, 172.68.4.9",
  "x-cdn-client": "203.0.113.7",
};

/** The body for these header lines, names and values in turn, so that one name can come twice. */
async function get(port: number, lines: readonly string[]): Promise<string> {
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const headers = ["Host", "api.example.com", ...lines];
    httpRequest({ port, host: "127.0.0.1", path: "/who", headers, agent: false }, resolve)
      .on("error", reject)
      .end();
  });
  return text(response);
}

describe.each<[string, typeof StableFastify]>([
  ["the stable version", StableFastify],
  ["the next version", NextFastify as unknown as typeof StableFastify],
])("fastifyAdapter on %s", (_, Fastify) => {
  describe("request.protocol", () => {
    const front = (protocol?: string, onWarning?: (warning: { code: string }) => void) =>
      new Hopwalk({
        proxies: [
          proxy({ name: "front", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1, protocol } }),
        ],
        onWarning,
      });
    const HTTPS = { "x-forwarded-for": "203.0.113.7", "x-forwarded-proto": "https" };
    const around = (raw: Parameters<typeof nodeInput>[0]): HopwalkInput => ({
      ...nodeInput(raw),
      connection: { kind: ConnectionKind.TCP, address: "198.51.100.9" },
    });

    it.each<[string, string, Parameters<typeof front>, object]>([
      ["what the proxy says", "https", ["x-forwarded-proto"], {}],
      [
        "the app's own connection around the proxy",
        "http",
        ["x-forwarded-proto"],
        { input: around },
      ],
      ["Fastify's own when no proxy says it", "http", [], {}],
      ["Fastify's own with trustProxy on", "https", [], { trustProxy: ["127.0.0.1"] }],
      [
        "what the proxy says also with trustProxy on",
        "http",
        ["x-real-protocol"],
        { trustProxy: ["127.0.0.1"] },
      ],
      [
        "Fastify's own when the proxy didn't say it",
        "http",
        ["x-real-protocol", vi.fn()],
        { headers: HTTPS },
      ],
      [
        "what the app put there before the adapter, when no proxy says it",
        "https",
        [],
        { own: { configurable: true, value: "https" } },
      ],
      [
        "what a getter of the app says, when no proxy says it",
        "https",
        [],
        { own: { configurable: true, get: () => "https" } },
      ],
      [
        "what the proxy says also when the app put something there",
        "https",
        ["x-forwarded-proto"],
        { own: { configurable: true, value: "http" } },
      ],
      [
        "the app's own when it can't be replaced",
        "http",
        ["x-forwarded-proto"],
        { own: { value: "http" } },
      ],
    ])(
      "is %s",
      async (_, expected, settings, {
        input,
        trustProxy,
        headers,
        own,
      }: {
        input?: typeof around;
        trustProxy?: string[];
        headers?: Record<string, string>;
        own?: PropertyDescriptor;
      }) => {
        const app = Fastify({ trustProxy: trustProxy ?? false });
        const seen: unknown[] = [];
        const see = (request: FastifyRequest) => void seen.push(request.protocol);
        if (own !== undefined)
          app.addHook("onRequest", async (request) => {
            Object.defineProperty(request, "protocol", own);
          });
        await app.register(
          fastifyAdapter(front(...settings), { input: input ?? fromLoadBalancer }),
        );
        app.addHook("onRequest", async (request) => see(request));
        app.addHook("onSend", async (request) => see(request));
        await app.register(
          async (child) => void child.get("/who", async (request) => see(request)),
        );
        await app.inject({
          url: "/who",
          headers: headers ?? { ...HTTPS, "x-real-protocol": "http" },
        });
        await app.close();
        expect(seen).toEqual([expected, expected, expected]);
      },
    );

    it.each<[string, string | undefined, string]>([
      ["that of the plugin's own adapter in its routes", "x-real-protocol", "http"],
      ["the app's when the plugin's own adapter doesn't know it", undefined, "https"],
    ])("is %s", async (_, inPlugin, expected) => {
      const adapter = (protocol?: string) =>
        fastifyAdapter(front(protocol), { input: fromLoadBalancer });
      const app = Fastify();
      await app.register(adapter("x-forwarded-proto"));
      app.get("/outside", (request) => request.protocol);
      await app.register(async (plugin) => {
        await plugin.register(adapter(inPlugin));
        plugin.get("/inside", (request) => request.protocol);
      });
      const headers = { ...HTTPS, "x-real-protocol": "http" };
      const outside = await app.inject({ url: "/outside", headers });
      const inside = await app.inject({ url: "/inside", headers });
      await app.close();
      expect([outside.body, inside.body]).toEqual(["https", expected]);
    });
  });

  describe("allowOnly and allowAllExcept", () => {
    const strong = (onWarning?: () => void) =>
      fastifyAdapter(new Hopwalk({ proxies: [loadBalancer], onWarning }), {
        input: fromLoadBalancer,
      });
    const from = (ip: string) => ({ "x-forwarded-for": ip });
    const FORBIDDEN = { statusCode: 403, error: "Forbidden", message: "Forbidden" };

    it("end a request before the route with a 403, and log why and whom", async () => {
      const onWarning = vi.fn();
      const logged: { err?: { reason: string; clientIp?: string } }[] = [];
      const stream = { write: (line: string) => void logged.push(JSON.parse(line)) };
      const app = Fastify({ logger: { stream } });
      const adapter = strong(onWarning);
      const route = vi.fn(async () => "in");
      await app.register(adapter);
      app.get("/health", route);
      await app.register(async (site) => {
        site.addHook("onRequest", adapter.allowAllExcept(["203.0.113.0/24"]));
        site.get("/", route);
        site.get("/admin", { onRequest: adapter.allowOnly(["198.51.100.0/24"]) }, route);
      });
      const ask = async (url: string, headers: Record<string, string>) => {
        const response = await app.inject({ url, headers });
        return response.statusCode === 200 ? response.body : response.json();
      };
      expect(await ask("/admin", from("198.51.100.7"))).toBe("in");
      expect(await ask("/", from("192.0.2.1"))).toBe("in");
      expect(await ask("/health", {})).toBe("in");
      expect(route).toHaveBeenCalledTimes(3);
      expect(await ask("/admin", from("192.0.2.1"))).toEqual(FORBIDDEN);
      expect(await ask("/", from("203.0.113.7"))).toEqual(FORBIDDEN);
      expect(await ask("/", {})).toEqual(FORBIDDEN);
      expect(route).toHaveBeenCalledTimes(3);
      await app.close();
      expect(
        logged.flatMap(({ err }) => (err === undefined ? [] : [[err.reason, err.clientIp]])),
      ).toEqual([
        ["NOT_IN_LIST", "192.0.2.1"],
        ["BLOCKED", "203.0.113.7"],
        ["NO_VISITOR", undefined],
      ]);
      expect(onWarning).not.toHaveBeenCalled();
    });

    it("leave the answer to the app's own error handler", async () => {
      const app = Fastify();
      const adapter = strong();
      await app.register(adapter);
      app.setErrorHandler(async (error, _request, reply) =>
        error instanceof AccessRefusedError
          ? reply.code(404).send({ reason: error.reason })
          : reply.code(500).send(),
      );
      app.get("/", { onRequest: adapter.allowOnly(["198.51.100.0/24"]) }, async () => "in");
      const response = await app.inject({ url: "/", headers: from("192.0.2.1") });
      await app.close();
      expect([response.statusCode, response.json()]).toEqual([404, { reason: "NOT_IN_LIST" }]);
    });
  });

  it("resolves on a real socket, with two lines of one header joined", async () => {
    const app = Fastify();
    const adapter = fastifyAdapter(chain(), { input: fromLoadBalancer });
    await app.register(adapter);
    app.get("/who", (request) => adapter.resolve(request).logFields());
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as { port: number };
    const lines = ["X-Forwarded-For", "203.0.113.7, 172.68.4.9", "X-CDN-Client", "203.0.113.7"];
    const single = await get(port, lines);
    const doubled = await get(port, [...lines, "X-CDN-Client", "198.51.100.9"]);
    await app.close();
    expect(JSON.parse(single)).toMatchObject({
      clientIp: "203.0.113.7",
      clientVia: "cdn",
      fullyTrusted: true,
    });
    expect(JSON.parse(doubled)).toMatchObject({
      anomalies: ["DUPLICATE_HEADER", "REPORT_INVALID"],
    });
  });

  it("resolves a client via a CDN and a health check under inject, the load balancer's address given through input", async () => {
    const app = Fastify();
    const adapter = fastifyAdapter(chain(), { input: fromLoadBalancer });
    await app.register(adapter);
    app.get("/who", (request) => adapter.resolve(request).logFields());
    const client = await app.inject({ method: "GET", url: "/who", headers: viaCdn });
    const health = await app.inject({
      method: "GET",
      url: "/who",
      headers: { "user-agent": "Health-Check/1" },
    });
    await app.close();
    expect(client.json()).toMatchObject({
      clientIp: "203.0.113.7",
      clientVia: "cdn",
      fullyTrusted: true,
    });
    expect(health.json()).toMatchObject({
      clientIp: "10.10.3.21",
      infrastructure: true,
      fullyTrusted: false,
      anomalies: ["STARTED_AT_PROXY"],
    });
  });

  it("covers the routes of child scopes, registered once on the root", async () => {
    const onWarning = vi.fn();
    const app = Fastify();
    const adapter = fastifyAdapter(chain(onWarning), { input: fromLoadBalancer });
    await app.register(adapter);
    await app.register(async (child) => {
      child.get("/child", (request) => adapter.resolve(request).logFields());
    });
    const response = await app.inject({ method: "GET", url: "/child", headers: viaCdn });
    await app.close();
    expect(response.json()).toMatchObject({ clientIp: "203.0.113.7", clientVia: "cdn" });
    expect(onWarning).not.toHaveBeenCalled();
  });

  it("keeps one result per request, readable from a hook that runs before the route", async () => {
    const app = Fastify();
    const adapter = fastifyAdapter(chain(), { input: fromLoadBalancer });
    await app.register(adapter);
    const fromHook: unknown[] = [];
    app.addHook("preHandler", (request, _reply, done) => {
      fromHook.push(adapter.resolve(request));
      done();
    });
    app.get("/who", (request) => ({ same: fromHook.at(-1) === adapter.resolve(request) }));
    const response = await app.inject({ method: "GET", url: "/who", headers: viaCdn });
    await app.close();
    expect(response.json()).toEqual({ same: true });
  });

  it("builds the input late, with one warning, for a request its hook did not see first", async () => {
    const onWarning = vi.fn();
    const app = Fastify();
    const early: unknown[] = [];
    const holder: {
      adapter?: { resolve(request: FastifyRequest): { client: { ip: string } | undefined } };
    } = {};
    app.addHook("onRequest", (request, _reply, done) => {
      early.push(holder.adapter?.resolve(request).client?.ip);
      done();
    });
    const adapter = fastifyAdapter(chain(onWarning), { input: fromLoadBalancer });
    holder.adapter = adapter;
    await app.register(adapter);
    app.get("/who", () => ({}));
    await app.inject({ method: "GET", url: "/who", headers: viaCdn });
    await app.inject({ method: "GET", url: "/who", headers: viaCdn });
    await app.close();
    expect(early).toEqual(["203.0.113.7", "203.0.113.7"]);
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "ADAPTER_REGISTERED_LATE",
    ]);
  });

  it("resolves before any hook too, in a log serializer and for a URL that Fastify can't read", async () => {
    const onWarning = vi.fn();
    const adapter = fastifyAdapter(chain(onWarning), { input: fromLoadBalancer });
    const early: unknown[] = [];
    const app = Fastify({
      logger: {
        stream: { write: () => {} },
        serializers: {
          req: (request: FastifyRequest) => ({
            ip: early.push(["serializer", adapter.resolve(request).client?.ip]),
          }),
        },
      },
      frameworkErrors: (_error, request, reply) => {
        early.push(["frameworkErrors", adapter.resolve(request as FastifyRequest).client?.ip]);
        void (reply as FastifyReply).code(400).send();
      },
    });
    await app.register(adapter);
    app.get("/who", () => ({}));
    await app.inject({ method: "GET", url: "/who", headers: viaCdn });
    await app.inject({ method: "GET", url: "/%zz", headers: viaCdn });
    await app.close();
    expect(early).toContainEqual(["serializer", "203.0.113.7"]);
    expect(early).toContainEqual(["frameworkErrors", "203.0.113.7"]);
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "ADAPTER_REGISTERED_LATE",
    ]);
  });

  it("warns only that the request came late when the plugin was never registered", async () => {
    const onWarning = vi.fn();
    const app = Fastify();
    const adapter = fastifyAdapter(chain(onWarning), { input: fromLoadBalancer });
    app.get("/who", (request) => adapter.resolve(request).logFields());
    const response = await app.inject({ method: "GET", url: "/who", headers: viaCdn });
    await app.close();
    expect(response.json()).toMatchObject({ clientIp: "203.0.113.7", clientVia: "cdn" });
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "ADAPTER_REGISTERED_LATE",
    ]);
  });

  it("warns on the first request when Fastify trusts every proxy", async () => {
    const onWarning = vi.fn();
    const app = Fastify({ trustProxy: true });
    const adapter = fastifyAdapter(chain(onWarning), { input: fromLoadBalancer });
    await app.register(adapter);
    app.get("/who", (request) => adapter.resolve(request).logFields());
    await app.inject({ method: "GET", url: "/who", headers: viaCdn });
    await app.inject({ method: "GET", url: "/who", headers: viaCdn });
    await app.close();
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "FRAMEWORK_TRUSTS_EVERY_PROXY",
    ]);
  });

  it.each<[boolean | number, string]>([
    [true, "FRAMEWORK_TRUSTS_EVERY_PROXY"],
    [2, "FRAMEWORK_COUNTS_PROXIES"],
  ])(
    "still warns when an app that never registered it asks first: trustProxy %j",
    async (trustProxy, code) => {
      const onWarning = vi.fn();
      const adapter = fastifyAdapter(chain(onWarning), { input: fromLoadBalancer });
      for (const isRegistered of [false, true]) {
        const app = Fastify({ trustProxy: isRegistered && (trustProxy as boolean) });
        if (isRegistered) await app.register(adapter);
        app.get("/who", (request) => adapter.resolve(request).logFields());
        await app.inject({ method: "GET", url: "/who", headers: viaCdn });
        await app.close();
      }
      expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
        "ADAPTER_REGISTERED_LATE",
        code,
      ]);
    },
  );

  it("also counts a trust function as trusting every proxy", async () => {
    const onWarning = vi.fn();
    const app = Fastify({ trustProxy: () => true });
    const adapter = fastifyAdapter(chain(onWarning), { input: fromLoadBalancer });
    await app.register(adapter);
    app.get("/who", (request) => adapter.resolve(request).logFields());
    await app.inject({ method: "GET", url: "/who", headers: viaCdn });
    await app.close();
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "FRAMEWORK_TRUSTS_EVERY_PROXY",
    ]);
  });

  it.each<[boolean | number | string, readonly string[]]>([
    [1, ["FRAMEWORK_COUNTS_PROXIES"]],
    [2, ["FRAMEWORK_COUNTS_PROXIES"]],
    [0, []],
    [false, []],
    ["loopback", []],
  ])(
    "warns once when Fastify is given a number of proxies: trustProxy %j",
    async (trustProxy, codes) => {
      const onWarning = vi.fn();
      // Fastify runs with a number, though its types leave it out.
      const app = Fastify({ trustProxy: trustProxy as boolean });
      const adapter = fastifyAdapter(chain(onWarning), { input: fromLoadBalancer });
      await app.register(adapter);
      app.get("/who", (request) => adapter.resolve(request).logFields());
      await app.inject({ method: "GET", url: "/who", headers: viaCdn });
      await app.inject({ method: "GET", url: "/who", headers: viaCdn });
      await app.close();
      expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual(codes);
    },
  );

  it("passes Fastify's request as input.request with a declared requestType", async () => {
    const seen: unknown[] = [];
    const typed = proxy({
      name: "web",
      trust: credential("token", (input: HopwalkInput<FastifyRequest>) => {
        seen.push(input.request.url, typeof input.request.raw);
        return false;
      }),
      reads: { header: "x-web-visitor-ip" },
    });
    const app = Fastify();
    const adapter = fastifyAdapter(
      new Hopwalk({ proxies: [typed], requestType: requestType<FastifyRequest>() }),
    );
    await app.register(adapter);
    app.get("/who", (request) => adapter.resolve(request).logFields());
    await app.inject({ method: "GET", url: "/who" });
    await app.close();
    expect(seen).toEqual(["/who", "object"]);
  });

  it("runs the real checks in a route test: the server with the test token is believed", async () => {
    const app = Fastify();
    const adapter = fastifyAdapter(chain(), { input: fromLoadBalancer });
    await app.register(adapter);
    app.get("/who", (request) => adapter.resolve(request).logFields());
    const [signed, unsigned] = await Promise.all(
      ["Bearer s", "Bearer x"].map((authorization) =>
        app.inject({
          method: "GET",
          url: "/who",
          headers: { ...viaCdn, authorization, "x-web-visitor-ip": "198.51.100.4" },
        }),
      ),
    );
    await app.close();
    expect(signed?.json()).toMatchObject({ clientIp: "198.51.100.4", clientVia: "web" });
    expect(unsigned?.json()).toMatchObject({ clientIp: "203.0.113.7", clientVia: "cdn" });
  });

  it("takes only a Hopwalk", () => {
    expect(() => fastifyAdapter({} as never)).toThrow(TypeError);
  });
});
