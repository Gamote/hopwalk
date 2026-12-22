// The app on the server of Bun or Deno, whichever runs this file: on a port, which it prints, and on the
// Unix socket that it is given.
import process from "node:process";
import { Hono } from "hono";
import { trialApp } from "./app.ts";

interface Runtimes {
  readonly Bun?: { serve(options: object): { readonly port: number } };
  readonly Deno?: {
    serve(options: object, handler: unknown): { readonly addr: { readonly port: number } };
  };
}

const { Bun, Deno } = globalThis as Runtimes;
const { fetch } = trialApp(Hono);
const [unix = ""] = process.argv.slice(2);
if (Bun) {
  Bun.serve({ unix, fetch });
  console.log(Bun.serve({ hostname: "127.0.0.1", port: 0, fetch }).port);
} else if (Deno) {
  const onListen = () => {};
  Deno.serve({ path: unix, onListen }, fetch);
  console.log(Deno.serve({ hostname: "127.0.0.1", port: 0, onListen }, fetch).addr.port);
}
