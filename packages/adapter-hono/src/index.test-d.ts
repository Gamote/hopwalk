import type { IncomingMessage } from "node:http";
import type { HttpBindings } from "@hono/node-server";
import { type Context, Hono } from "hono";
import { hc } from "hono/client";
import type { Context as Context4, Hono as Hono4 } from "hono-4";
import { credential, Hopwalk, type HopwalkInput, proxy, type ResultOf, requestType } from "hopwalk";
import { expectTypeOf, test } from "vitest";
import { honoAdapter } from "./index.js";

const nginx = proxy({ name: "nginx", trust: ["127.0.0.0/8"], reads: { forwardedFor: 1 } });
const hopwalk = new Hopwalk({ proxies: [nginx] });
const hopwalkHono = honoAdapter(hopwalk);

test("the app keeps its own bindings, variables and typed client", () => {
  interface Env {
    Bindings: HttpBindings;
    Variables: { user: { id: string } };
  }
  const app = new Hono<Env>()
    .use(hopwalkHono)
    .get("/me", hopwalkHono.allowAllExcept(["203.0.113.0/24"]), (c) => {
      expectTypeOf(c.get("user")).toEqualTypeOf<{ id: string }>();
      expectTypeOf(c.env).toEqualTypeOf<HttpBindings>();
      const result = hopwalkHono.resolve(c);
      expectTypeOf<typeof result>().toEqualTypeOf<ResultOf<typeof hopwalk>>();
      // @ts-expect-error no proxy has this name
      result.at("cloudflare");
      return c.json({ ip: result.visitor?.ip ?? "unknown" });
    });
  const client = hc<typeof app>("http://localhost");
  type Me = Awaited<ReturnType<Awaited<ReturnType<typeof client.me.$get>>["json"]>>;
  expectTypeOf<Me>().toEqualTypeOf<{ ip: string }>();
});

test("a list goes before one route, several, or all methods", () => {
  const list = hopwalkHono.allowAllExcept(["203.0.113.0/24"]);
  const app = new Hono();
  app.on("GET", ["/a", "/b"], list, (c) => c.text(""));
  app.on(["GET", "PUT"], "/a", list, (c) => c.text(""));
  app.all("/a", list, (c) => c.text(""));
});

test("Hono 4 takes the adapter and its lists", () => {
  const app = {} as Hono4;
  app.on("GET", ["/a", "/b"], hopwalkHono, (c) => c.text(""));
  app.use(hopwalkHono);
  app.get("/", hopwalkHono.allowAllExcept(["203.0.113.0/24"]), (c) => c.text(""));
  hopwalkHono.resolve({} as Context4);
});

test("the settings' request type is Hono's context", () => {
  const checked = (check: (input: HopwalkInput<Context>) => boolean) =>
    new Hopwalk({
      requestType: requestType<Context>(),
      proxies: [
        proxy({
          name: "web",
          trust: credential("token", check),
          reads: { header: "x-web-visitor-ip" },
        }),
      ],
    });
  const adapter = honoAdapter(checked((input) => input.request.req.path === "/"));
  new Hono().use(adapter).get("/", (c) => c.json(adapter.resolve(c).logFields()));
  // @ts-expect-error Hono does not pass Node's request
  honoAdapter(new Hopwalk({ requestType: requestType<IncomingMessage>() }));
});

test("the instance comes first, and input returns an input", () => {
  // @ts-expect-error the instance comes first
  honoAdapter({ input: () => ({}) });
  // @ts-expect-error input returns an input
  honoAdapter(hopwalk, { input: () => "203.0.113.7" });
});
