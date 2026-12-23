import type { AddressInfo } from "node:net";
import { type HttpBindings, serve } from "@hono/node-server";
import { type Context, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { Hono as Hono4 } from "hono-4";
import {
  AccessRefusedError,
  Assurance,
  ConnectionKind,
  credential,
  Hopwalk,
  type HopwalkInput,
  proxy,
  requestType,
} from "hopwalk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { trialApp } from "../test/app.js";
import { ask, askAfterwards, requests } from "../test/requests.js";
import { honoAdapter } from "./index.js";

/** Serves the app on Node for as long as `use` takes. */
async function onNode<T>(
  app: { fetch: Hono["fetch"] },
  use: (server: { port: number }) => Promise<T>,
): Promise<T> {
  const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    return await use({ port: (server.address() as AddressInfo).port });
  } finally {
    server.close();
  }
}

describe.each<[string, typeof Hono]>([
  ["Hono 5", Hono],
  ["Hono 4", Hono4 as unknown as typeof Hono],
])("honoAdapter on Node with %s", (_, HonoClass) => {
  let server: ReturnType<typeof serve>;
  let port: number;
  beforeAll(async () => {
    server = serve({ fetch: trialApp(HonoClass).fetch, port: 0, hostname: "127.0.0.1" });
    await new Promise((resolve) => server.once("listening", resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => {
    server.close();
  });

  it.each(requests("http"))("gives %s", async (_title, path, lines, answer) => {
    expect(await ask({ port }, path, lines)).toEqual(answer);
  });

  it("still gives the visitor after they left", async () => {
    expect(await askAfterwards({ port })).toEqual([200, "203.0.113.7"]);
  });
});

describe("the connection on each runtime", () => {
  const headers = new Headers({ "x-forwarded-for": "203.0.113.7" });
  const bun = (address: string | undefined, protocol = "http:") => ({
    requestIP: () => (address === undefined ? null : { address }),
    url: { protocol },
  });
  const deno = (transport: string, hostname?: string) => ({ remoteAddr: { transport, hostname } });
  const tcp = { kind: "TCP", ip: "192.0.2.1" };

  it.each<[string, object, object, string[]?]>([
    ["Bun", bun("192.0.2.1"), { connection: tcp, protocol: "http" }],
    ["Bun with https", bun("192.0.2.1", "https:"), { connection: tcp, protocol: "https" }],
    ["Bun for a visitor who left", bun(undefined), { connection: { kind: "TCP" } }],
    ["Bun on a Unix socket", bun(undefined, "unix:"), { connection: { kind: "UNIX_SOCKET" } }],
    ["Bun as { server }", { server: bun("192.0.2.1") }, { connection: tcp }],
    ["Deno", deno("tcp", "192.0.2.1"), { connection: tcp, protocol: undefined }],
    ["Deno on a Unix socket", deno("unix"), { connection: { kind: "UNIX_SOCKET" } }],
    [
      "Deno on another transport",
      deno("vsock"),
      { connection: { kind: "UNREADABLE" } },
      ["INPUT_UNREADABLE"],
    ],
  ])("is read on %s", async (_, env, expected, warnings = []) => {
    const onWarning = vi.fn();
    const adapter = honoAdapter(new Hopwalk({ onWarning }));
    const app = new Hono();
    app.use(adapter);
    let seen: unknown;
    app.get("/", (c) => {
      const { connection, protocol } = adapter.resolve(c);
      seen = { connection, protocol };
      return c.body(null);
    });
    await app.fetch(new Request("https://app.test/", { headers }), env);
    expect(seen).toMatchObject(expected);
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual(warnings);
  });

  it.each([
    ["the header", { host: "app.test:8443" }, "app.test:8443"],
    [
      "both, when a visitor sent two names",
      { host: "shop.example" },
      "app.test:8443, shop.example",
    ],
    ["the address of the request over HTTP/2, where Deno gives no header", {}, "app.test:8443"],
  ])("has the name of the site on Deno from %s", async (_, sent, expected) => {
    const read: unknown[] = [];
    const check = credential(
      "any",
      ({ headers }) => read.push(headers.get("Host"), headers.get("X-Other")) > 0,
    );
    const gateway = proxy({ name: "gateway", trust: check, reads: { header: "x-client" } });
    const adapter = honoAdapter(new Hopwalk({ proxies: [gateway] }));
    const app = new Hono();
    app.use(adapter);
    app.get("/", (c) => c.text(adapter.resolve(c).stoppedAt?.reason ?? ""));
    const request = new Request("https://app.test:8443/?a=@b", { headers: sent });
    await app.fetch(request, deno("tcp", "192.0.2.1"));
    expect(read).toEqual([expected, null]);
  });

  it.each([
    ["nothing", undefined],
    ["null", null],
    ["the bindings of a platform", { KEY: "value" }],
    ["a server that is a text", { server: "app" }],
    ["a server that is null", { server: null }],
  ])("gives nobody and warns once when Hono was given %s", async (_, env) => {
    const onWarning = vi.fn();
    const adapter = honoAdapter(new Hopwalk({ onWarning }));
    const app = new Hono();
    app.use(adapter);
    app.get("/", (c) => c.text(adapter.resolve(c).visitor?.ip ?? "nobody"));
    for (const _ of [1, 2]) expect(await (await app.request("/", {}, env)).text()).toBe("nobody");
    expect(onWarning).toHaveBeenCalledTimes(1);
    expect(onWarning.mock.lastCall?.[0]).toMatchObject({
      code: "UNEXPECTED_ERROR",
      error: { message: expect.stringContaining("app.fetch(request, env)") },
    });
  });
});

describe("given a part of Hono's context", () => {
  it.each<[string, (c: Context) => unknown]>([
    ["c.req", (c) => c.req],
    ["c.req.raw", (c) => c.req.raw],
    ["c.env", (c) => c.env],
  ])(
    "warns once that it isn't a request, and not that the adapter is late: %s",
    async (_, part) => {
      const onWarning = vi.fn();
      const adapter = honoAdapter(new Hopwalk({ onWarning }));
      const app = new Hono();
      app.use(adapter);
      app.get("/", (c) => c.text(adapter.resolve(part(c) as never).visitor?.ip ?? "nobody"));
      const env = { remoteAddr: { transport: "tcp", hostname: "203.0.113.7" } };
      for (const _ of [1, 2]) expect(await (await app.request("/", {}, env)).text()).toBe("nobody");
      expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual(["INPUT_UNREADABLE"]);
    },
  );
});

describe("the option input", () => {
  it("builds the input from Hono's context, on any platform", async () => {
    const adapter = honoAdapter(new Hopwalk(), {
      input: (c) => ({
        connection: { kind: ConnectionKind.TCP, address: (c.env as { peer: string }).peer },
        headers: c.req.raw.headers,
      }),
    });
    const app = new Hono();
    app.use(adapter);
    app.get("/", (c) => c.text(adapter.resolve(c).visitor?.ip ?? "nobody"));
    const response = await app.request("/", {}, { peer: "203.0.113.7" });
    expect(await response.text()).toBe("203.0.113.7");
  });

  it("gets a check for a secret Hono's context only when the settings declare it", async () => {
    const seen: unknown[] = [];
    const reads = { header: "x-web-visitor-ip" } as const;
    const typed = honoAdapter(
      new Hopwalk({
        requestType: requestType<Context>(),
        proxies: [
          proxy({
            name: "web",
            trust: credential("token", (input: HopwalkInput<Context>) => {
              seen.push(input.request.req.path);
              return false;
            }),
            reads,
          }),
        ],
      }),
    );
    const plain = honoAdapter(
      new Hopwalk({
        proxies: [
          proxy({
            name: "web",
            trust: credential("token", (input) => {
              seen.push("request" in input);
              return false;
            }),
            reads,
          }),
        ],
      }),
    );
    const app = new Hono();
    app.use(typed, plain);
    app.get("/who", (c) => {
      typed.resolve(c);
      plain.resolve(c);
      return c.body(null);
    });
    await onNode(app, (server) => ask(server, "/who", []));
    expect(seen).toEqual(["/who", false]);
  });
});

describe("a refused request", () => {
  const settings = () =>
    honoAdapter(
      new Hopwalk({
        proxies: [proxy({ name: "nginx", trust: ["127.0.0.0/8"], reads: { forwardedFor: 1 } })],
      }),
    );

  it("ends with Hono's own error, so that the app's handler gives a 403 and a log gets the reason", async () => {
    const adapter = settings();
    const causes: unknown[] = [];
    const app = new Hono();
    app.onError((error, c) =>
      error instanceof HTTPException ? error.getResponse() : c.text("Internal Server Error", 500),
    );
    app.use(async (c, next) => {
      await next();
      causes.push(c.error?.cause);
    });
    app.use(adapter, adapter.allowAllExcept(["203.0.113.0/24"]));
    app.get("/", (c) => c.text("in"));
    const answer = await onNode(app, (server) =>
      ask(server, "/", ["X-Forwarded-For", "203.0.113.7"]),
    );
    expect(answer).toEqual([403, "Forbidden"]);
    expect(causes).toEqual([expect.any(AccessRefusedError)]);
    expect(causes).toMatchObject([{ reason: "BLOCKED", clientIp: "203.0.113.7" }]);
  });

  it("is refused at start when the settings can never give a strong address", () => {
    expect(() => settings().allowOnly(["203.0.113.0/24"])).toThrow(/STRONG/);
    expect(() =>
      settings().allowOnly(["203.0.113.0/24"], { minimumAssurance: Assurance.WEAK }),
    ).not.toThrow();
  });
});

it("warns once when the adapter stands behind the route", async () => {
  const onWarning = vi.fn();
  const adapter = honoAdapter(new Hopwalk({ onWarning }));
  const app = new Hono<{ Bindings: HttpBindings }>();
  app.get("/", (c) => c.text(adapter.resolve(c).visitor?.ip ?? "nobody"));
  app.use(adapter);
  const answers = await onNode(app as unknown as Hono, async (server) => [
    await ask(server, "/", []),
    await ask(server, "/", []),
  ]);
  expect(answers).toEqual([
    [200, "127.0.0.1"],
    [200, "127.0.0.1"],
  ]);
  expect(onWarning.mock.calls).toEqual([
    [
      expect.objectContaining({
        code: "ADAPTER_REGISTERED_LATE",
        message: expect.stringContaining("hono adapter"),
      }),
    ],
  ]);
});

it("takes only a Hopwalk, and never fails for something that isn't a context", () => {
  expect(() => honoAdapter({} as never)).toThrow(TypeError);
  const adapter = honoAdapter(new Hopwalk({ onWarning: () => {} }));
  for (const value of [undefined, null, "x", {}])
    expect(adapter.resolve(value as never).visitor).toBeUndefined();
});
