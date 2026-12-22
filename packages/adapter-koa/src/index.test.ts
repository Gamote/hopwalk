import { request as httpRequest, type IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { setTimeout } from "node:timers/promises";
import { nodeInput } from "@hopwalk/adapter-node";
import {
  type AnyProxy,
  Assurance,
  ConnectionKind,
  credential,
  Hopwalk,
  type HopwalkInput,
  ipRanges,
  proxy,
  requestType,
  specialRanges,
} from "hopwalk";
import Koa from "koa";
import { describe, expect, it, vi } from "vitest";
import { type KoaAdapter, koaAdapter } from "./index.js";

// Its types are those of `koa`.
const Koa2: typeof Koa = createRequire(import.meta.url)("koa-2");

/** Behind a proxy at these addresses, which writes the protocol into the header `protocol`. */
const behind = (trust: Parameters<typeof ipRanges>[0], protocol?: string) =>
  new Hopwalk({
    proxies: [
      proxy({
        name: "nginx",
        trust: ipRanges(trust, { exclusive: "only the test connects from there" }),
        reads: { forwardedFor: 1, protocol },
      }),
    ],
  });
/** Whoever connects from this machine is the proxy. */
const nginx = () => koaAdapter(behind(specialRanges.loopback, "x-forwarded-proto"));
/** Whoever connects from this machine goes around the proxy. */
const elsewhere = () => koaAdapter(behind(["10.10.0.0/16"], "x-forwarded-proto"));

/** Serves the app for as long as `use` takes, which asks it with header lines, names and values in turn. */
async function serve<T>(
  app: Koa,
  use: (ask: (path: string, ...lines: string[]) => Promise<[number, string]>) => Promise<T>,
): Promise<T> {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    return await use(async (path, ...lines) => {
      const response = await new Promise<IncomingMessage>((resolve, reject) => {
        const headers = ["Host", "app.test", "Connection", "close", ...lines];
        httpRequest({ host: "127.0.0.1", port, path, headers, agent: false }, resolve)
          .on("error", reject)
          .end();
      });
      return [response.statusCode ?? 0, await text(response)];
    });
  } finally {
    server.close();
  }
}

/** Behind a proxy that says nothing about the protocol. */
const silent = () => koaAdapter(behind(specialRanges.loopback));
/** The app's own answer for the protocol. */
const put = (own: PropertyDescriptor) => (): Koa.Middleware => (ctx, next) => {
  Object.defineProperty(ctx.request, "protocol", own);
  return next();
};

describe.each([
  ["Koa 3", Koa],
  ["Koa 2", Koa2],
])("koaAdapter on %s", (_, KoaClass) => {
  it("gives the visitor, whatever they made up in front", async () => {
    const adapter = nginx();
    const app = new KoaClass();
    app.use(adapter);
    app.use((ctx) => {
      ctx.body = adapter.resolve(ctx).visitor?.ip;
    });
    await serve(app, async (ask) => {
      expect(await ask("/", "X-Forwarded-For", "6.6.6.6, 203.0.113.7")).toEqual([
        200,
        "203.0.113.7",
      ]);
      expect(
        await ask("/", "X-Forwarded-For", "6.6.6.6", "X-Forwarded-For", "203.0.113.9"),
      ).toEqual([200, "203.0.113.9"]);
    });
  });

  it("still gives the visitor after they left", async () => {
    const adapter = nginx();
    const app = new KoaClass();
    let afterwards: string | undefined;
    app.use(adapter);
    app.use((ctx) => {
      ctx.body = "bye";
      void setTimeout(50).then(() => {
        afterwards = adapter.resolve(ctx).visitor?.ip;
      });
    });
    await serve(app, async (ask) => {
      await ask("/", "X-Forwarded-For", "203.0.113.7");
      await vi.waitFor(() => expect(afterwards).toBe("203.0.113.7"));
    });
  });

  it("ends a refused request with a 403, and tells the app why", async () => {
    const visitors = nginx();
    const strangers = elsewhere();
    const app = new KoaClass();
    const refused: unknown[] = [];
    app.on("error", ({ reason, clientIp }) => refused.push([reason, clientIp]));
    const lists: Record<string, Koa.Middleware> = {
      "/office": visitors.allowOnly(["203.0.113.0/24"]),
      "/open": visitors.allowAllExcept(["203.0.113.0/24"]),
      "/around/office": strangers.allowOnly(["203.0.113.0/24"]),
      "/around/open": strangers.allowAllExcept(["203.0.113.0/24"]),
    };
    app.use(visitors);
    app.use(strangers);
    app.use((ctx, next) => lists[ctx.path]?.(ctx, next));
    app.use(async (ctx) => {
      await setTimeout(1);
      ctx.body = "in";
    });
    await serve(app, async (ask) => {
      const listed = ["X-Forwarded-For", "203.0.113.7"];
      const other = ["X-Forwarded-For", "203.0.113.7, 198.51.100.1"];
      expect(await ask("/office", ...listed)).toEqual([200, "in"]);
      expect(await ask("/open", ...other)).toEqual([200, "in"]);
      for (const [path, lines] of [
        ["/office", other],
        ["/open", listed],
        ["/around/office", listed],
        ["/around/open", other],
      ] as const)
        expect(await ask(path, ...lines), path).toEqual([403, "Forbidden"]);
    });
    expect(refused).toEqual([
      ["NOT_IN_LIST", "198.51.100.1"],
      ["BLOCKED", "203.0.113.7"],
      ["NO_VISITOR", "127.0.0.1"],
      ["NO_VISITOR", "127.0.0.1"],
    ]);
  });

  it.each<[string, string, boolean, (() => Koa.Middleware)[], object?]>([
    ["what the proxy says", "https", true, [nginx]],
    ["the app's own connection around the proxy", "http", false, [elsewhere]],
    ["Koa's own when no proxy says it", "http", false, [silent]],
    ["Koa's own with the setting proxy on", "https", true, [silent], { proxy: true }],
    ["that of the first of two adapters", "https", true, [nginx, elsewhere]],
    [
      "what the app put there before the adapter, when no proxy says it",
      "https",
      true,
      [put({ configurable: true, value: "https" }), silent],
    ],
    [
      "what a getter of the app says, when no proxy says it",
      "https",
      true,
      [put({ configurable: true, get: () => "https" }), silent],
    ],
    [
      "the app's own connection also when the app copied the header of a visitor",
      "http",
      false,
      [put({ configurable: true, value: "https" }), elsewhere],
    ],
    ["the app's own when it can't be replaced", "http", false, [put({ value: "http" }), nginx]],
    [
      "what the app puts there after the adapter",
      "https",
      true,
      [elsewhere, put({ value: "https" })],
    ],
  ])(
    "makes every way to ask for the protocol say %s",
    async (_title, protocol, secure, adapters, options) => {
      const app = new KoaClass(options);
      for (const adapter of adapters) app.use(adapter());
      app.use((ctx) => {
        let cookie = "sent";
        try {
          ctx.cookies.set("session", "1", { secure: true });
        } catch {
          cookie = "refused";
        }
        ctx.body = [ctx.protocol, ctx.secure, ctx.href, ctx.URL.protocol, cookie];
      });
      await serve(app, async (ask) => {
        const [, body] = await ask(
          "/a",
          "X-Forwarded-For",
          "203.0.113.7",
          "X-Forwarded-Proto",
          "https",
        );
        expect(JSON.parse(body)).toEqual([
          protocol,
          secure,
          `${protocol}://app.test/a`,
          `${protocol}:`,
          secure ? "sent" : "refused",
        ]);
      });
    },
  );

  it("gives the visitor to a middleware that comes before it, and warns once", async () => {
    const onWarning = vi.fn();
    const adapter = koaAdapter(
      new Hopwalk({
        proxies: [
          proxy({ name: "nginx", trust: specialRanges.loopback, reads: { forwardedFor: 1 } }),
        ],
        minimumAssurance: Assurance.WEAK,
        onWarning,
      }),
    );
    const app = new KoaClass();
    app.use((ctx, next) => {
      ctx.body = adapter.resolve(ctx).visitor?.ip;
      return next();
    });
    app.use(adapter);
    await serve(app, async (ask) => {
      for (const ip of ["203.0.113.7", "203.0.113.9"])
        expect(await ask("/", "X-Forwarded-For", ip)).toEqual([200, ip]);
    });
    expect(onWarning.mock.calls.map(([warning]) => warning)).toMatchObject([
      { code: "ADAPTER_REGISTERED_LATE", message: expect.stringContaining("koa adapter") },
    ]);
  });

  it.each([
    [{}, []],
    [{ proxy: true }, ["FRAMEWORK_TRUSTS_EVERY_PROXY"]],
    [{ proxy: true, maxIpsCount: 1 }, ["FRAMEWORK_COUNTS_PROXIES"]],
    [{ maxIpsCount: 1 }, []],
  ])("warns when new Koa(%j) lets a visitor choose ctx.ip", async (options, codes) => {
    const onWarning = vi.fn();
    const app = new KoaClass(options);
    app.use(koaAdapter(new Hopwalk({ onWarning })));
    await serve(app, (ask) => ask("/"));
    expect(onWarning.mock.calls.map(([{ code }]) => code)).toEqual(codes);
  });
});

it("refuses at start a list for strong addresses when the settings can never give one", () => {
  const adapter = koaAdapter(
    new Hopwalk({
      proxies: [
        proxy({ name: "nginx", trust: specialRanges.loopback, reads: { forwardedFor: 1 } }),
      ],
    }),
  );
  expect(() => adapter.allowOnly(["203.0.113.0/24"])).toThrow(/STRONG/);
  expect(() =>
    adapter.allowOnly(["203.0.113.0/24"], { minimumAssurance: Assurance.WEAK }),
  ).not.toThrow();
});

describe("the options", () => {
  const answer = async <Proxies extends readonly AnyProxy[]>(adapter: KoaAdapter<Proxies>) => {
    const app = new Koa();
    app.use(adapter);
    app.use((ctx) => {
      ctx.body = adapter.resolve(ctx).visitor?.ip ?? "nobody";
    });
    return serve(app, (ask) => ask("/", "X-Client", "203.0.113.7"));
  };

  it("let the app build the input from Koa's context", async () => {
    const adapter = koaAdapter(new Hopwalk(), {
      input: (ctx) => ({
        ...nodeInput(ctx.req),
        connection: { kind: ConnectionKind.TCP, address: "198.51.100.4" },
      }),
    });
    expect(await answer(adapter)).toEqual([200, "198.51.100.4"]);
  });

  it("give a check in the settings Koa's context, when they declare it", async () => {
    const gateway = proxy({
      name: "gateway",
      trust: credential("path", (input: HopwalkInput<Koa.Context>) => input.request.path === "/"),
      reads: { header: "x-client" },
    });
    const hopwalk = new Hopwalk({ requestType: requestType<Koa.Context>(), proxies: [gateway] });
    expect(await answer(koaAdapter(hopwalk))).toEqual([200, "203.0.113.7"]);
  });
});
