import { setTimeout } from "node:timers/promises";
import { honoAdapter } from "@hopwalk/adapter-hono";
import type { Hono } from "hono";
import { exclusiveConnection, Hopwalk, ipRanges, proxy, specialRanges } from "hopwalk";

const behind = (trust: Parameters<typeof proxy>[0]["trust"]) =>
  honoAdapter(
    new Hopwalk({
      proxies: [
        proxy({ name: "nginx", trust, reads: { forwardedFor: 1, protocol: "x-forwarded-proto" } }),
      ],
      hosts: ["app.test"],
      onWarning: () => {},
    }),
  );

/** One app for every runtime. Whoever connects from this machine is its proxy, except under `/around`. */
export function trialApp(HonoClass: typeof Hono): Hono {
  const nginx = behind(
    ipRanges(specialRanges.loopback, { exclusive: "only the test connects from this machine" }),
  );
  const elsewhere = behind(
    ipRanges(["10.10.0.0/16"], { exclusive: "nothing here has such an address" }),
  );
  const socket = behind(exclusiveConnection("only the test can open the socket"));
  let afterwards: string | undefined;
  const app = new HonoClass();
  app.use(nginx, elsewhere, socket);
  app.get("/who", async (c) => {
    await setTimeout(1);
    const result = nginx.resolve(c);
    const { visitor, protocol, host } = result;
    const { ip, assurance } = visitor ?? {};
    return c.json({ ip, assurance, key: result.rateLimitKey(), protocol, host });
  });
  app.get("/around/who", (c) => {
    const { visitor, stoppedAt, protocol } = elsewhere.resolve(c);
    return c.json({ visitor, reason: stoppedAt?.reason, protocol });
  });
  app.get("/office", nginx.allowOnly(["203.0.113.0/24"]), async (c) => {
    await setTimeout(1);
    return c.text("in");
  });
  app.get("/around/office", elsewhere.allowOnly(["203.0.113.0/24"]), (c) => c.text("in"));
  app.get("/open", nginx.allowAllExcept(["203.0.113.0/24"]), (c) => c.text("in"));
  app.get("/around/open", elsewhere.allowAllExcept(["203.0.113.0/24"]), (c) => c.text("in"));
  app.get("/unix", (c) => {
    const { connection, visitor } = socket.resolve(c);
    return c.json({ connection, visitor: visitor?.ip });
  });
  app.get("/leave", (c) => {
    void setTimeout(50).then(() => {
      afterwards = nginx.resolve(c).visitor?.ip;
    });
    return c.text("bye");
  });
  app.get("/left", (c) => c.text(afterwards ?? "nobody"));
  return app;
}
