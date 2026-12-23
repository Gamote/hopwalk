// Sends the requests of requests.ts to the app on Bun and on Deno, with the built packages. Both have to be
// installed: a runtime that is missing fails here, and nothing is skipped.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import http2 from "node:http2";
import { tmpdir } from "node:os";
import path from "node:path";
import { json } from "node:stream/consumers";
import { after, before, describe, it } from "node:test";
import { ask, askAfterwards, requests } from "./requests.ts";

const runtimes = [
  { name: "Bun", command: "bun", args: ["run"], ownProtocol: "http", takesHttp2: false },
  {
    name: "Deno",
    command: "deno",
    args: ["run", "--allow-all"],
    ownProtocol: undefined,
    takesHttp2: true,
  },
] as const;

for (const { name, command, args, ownProtocol, takesHttp2 } of runtimes)
  describe(`honoAdapter on ${name}`, () => {
    const folder = mkdtempSync(path.join(tmpdir(), "hopwalk-hono-"));
    const socketPath = path.join(folder, "app.sock");
    let server: ChildProcess;
    let port: number;
    before(async () => {
      server = spawn(command, [...args, path.join(import.meta.dirname, "serve.ts"), socketPath], {
        stdio: ["ignore", "pipe", "inherit"],
      });
      const started = await Promise.race([
        once(server.stdout as NodeJS.ReadableStream, "data"),
        once(server, "exit").then(() => []),
      ]).catch(() => assert.fail(`${name} isn't installed, or isn't on the PATH as "${command}"`));
      port = Number(started[0]);
      assert.ok(port > 0, `${name} didn't start the app`);
    });
    after(() => {
      server.kill();
      rmSync(folder, { recursive: true });
    });

    for (const [title, route, lines, answer] of requests(ownProtocol))
      it(`gives ${title}`, async () => {
        assert.deepEqual(await ask({ port }, route, lines), answer);
      });

    if (takesHttp2)
      it("knows the host over HTTP/2 without TLS, and none when a visitor sends two", async () => {
        const client = http2.connect(`http://127.0.0.1:${port}`);
        const hostFor = async (names: http2.OutgoingHttpHeaders) => {
          const answer = await json(client.request({ ":path": "/who", ...names }));
          return (answer as { host?: string }).host;
        };
        assert.equal(await hostFor({ ":authority": "app.test" }), "app.test");
        assert.equal(await hostFor({ ":authority": "other.test", host: "app.test" }), undefined);
        client.close();
      });

    it("still gives the visitor after they left", async () => {
      assert.deepEqual(await askAfterwards({ port }), [200, "203.0.113.7"]);
    });

    it("knows a Unix socket", async () => {
      const [, answer] = await ask({ socketPath }, "/unix", ["X-Forwarded-For", "203.0.113.7"]);
      assert.deepEqual(answer, { connection: { kind: "UNIX_SOCKET" }, visitor: "203.0.113.7" });
    });
  });
