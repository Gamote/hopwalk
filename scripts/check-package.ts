// The packages as an app installs them: each one packed (which builds it) and unpacked into a folder
// where, as with pnpm, it finds only the packages it declares. Then an app's code is compiled against
// them with declarations and run, the documentation's examples are compiled, its list of codes and
// their anchors are compared with the packages', and every package is loaded by import and by require.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
/** The private package whose tests are an app's: it declares every package and framework they use. */
const tests = path.join(root, "packages", "tests");
const unnameable =
  "A type the app's declarations name is not exported by any package: export it from the src/index.ts of the package it belongs to.";

/**
 * What the examples use of Next.js and of the tools that take an address, which are too large to install
 * for their types alone, and of Bun and Deno, whose types clash with Node's. It can't notice a change in
 * any of them.
 */
const notInstalled = `declare module "@opentelemetry/instrumentation-http" {
  export class HttpInstrumentation {
    constructor(options: {
      startIncomingSpanHook(request: import("node:http").IncomingMessage): Record<string, string | undefined>;
    });
  }
}
declare module "@sentry/node" {
  export function init(options: object): void;
  export function setUser(user: { ip_address: string | null }): void;
}
declare module "better-auth" {
  export function betterAuth(options: object): { handler(request: Request): Promise<Response> };
}
declare module "better-auth/node" {
  export function fromNodeHeaders(headers: import("node:http").IncomingHttpHeaders): Headers;
}
declare module "dd-trace" {
  const tracer: {
    use(
      framework: "express" | "fastify",
      options: {
        hooks: {
          request(
            span?: { setTag(name: string, value: string | undefined): void },
            request?: import("node:http").IncomingMessage,
          ): void;
        };
      },
    ): void;
  };
  export default tracer;
}
declare module "morgan" {
  const morgan: {
    (format: string): import("express").RequestHandler;
    token<Req>(name: string, value: (request: Req) => string | undefined): void;
  };
  export default morgan;
}
declare module "next/headers" {
  export function headers(): Promise<Headers>;
}
declare module "next/server" {
  export class NextRequest extends Request {
    readonly nextUrl: { readonly pathname: string };
  }
  export class NextResponse extends Response {
    static next(init: { request: { headers: Headers } }): NextResponse;
  }
}
declare module "pino-http" {
  type Logged = { id: unknown; method: string; url: string; raw: import("express").Request };
  export function pinoHttp(options: {
    serializers: { req(request: Logged): object };
  }): import("express").RequestHandler;
}
declare module "posthog-node" {
  export class PostHog {
    constructor(key: string);
    capture(event: { distinctId: string; event: string; properties: object }): void;
    withContext(context: { properties: object }, run: () => void): void;
  }
  export function setupExpressRequestContext(posthog: PostHog, app: import("express").Express): void;
}
declare const Bun: {
  serve(options: {
    port: number;
    fetch(
      request: Request,
      server: { readonly url: URL; requestIP(request: Request): { address: string } | null },
    ): Response;
  }): void;
};
declare const Deno: {
  serve(
    options: { port: number },
    handler: (request: Request, info: { remoteAddr: { hostname: string } }) => Response,
  ): void;
};
`;

/**
 * The pages for frameworks that aren't installed here. Many bundle an app, so their examples import files
 * without an ending and use types that exist only inside such an app. The calls to hopwalk are checked. What
 * went through the framework, a result of hopwalk included, is checked only where the types below name it.
 */
const untypedPages = [
  "astro",
  "elysia",
  "graphql",
  "h3-and-nitro",
  "nuxt",
  "react-router",
  "socket-io",
  "solidstart",
  "sveltekit",
  "tanstack-start",
  "trpc",
  "ws",
].map((name) => `docs/frameworks/${name}.md`);
const untyped = `declare module "$app/env";
declare module "*/$types" {
  export type RequestHandler = any;
}
declare module "*+types/admin" {
  export namespace Route {
    type MiddlewareFunction = any;
    type ComponentProps = any;
  }
}
declare module "*+types/home" {
  export namespace Route {
    type LoaderArgs = any;
    type ComponentProps = any;
  }
}
declare module "*/hopwalk.js" {
  export const hopwalk: import("hopwalk").Hopwalk;
  export const hopwalkFastify: import("@hopwalk/adapter-fastify").FastifyAdapter<readonly [], unknown>;
}
declare module "@apollo/server" {
  export class ApolloServer<Context> {
    constructor(options: any);
    readonly context?: Context;
  }
}
declare module "@apollo/server/standalone";
declare module "@elysiajs/node";
declare module "@nestjs/graphql";
declare module "@react-router/express";
declare module "@solidjs/router";
declare module "@solidjs/start";
declare module "@solidjs/start/middleware";
declare module "@sveltejs/adapter-node";
declare module "@sveltejs/kit" {
  export type RequestEvent = any;
  export const error: any;
  export const json: any;
}
declare module "@sveltejs/kit/hooks" {
  export type Handle = any;
}
declare module "@tanstack/react-router";
declare module "@tanstack/react-start";
declare module "@trpc/server" {
  interface Procedure<Ctx> {
    use(run: (call: { ctx: Ctx; next(): any }) => any): Procedure<Ctx>;
    input(parse: (value: unknown) => any): Procedure<Ctx>;
    query(run: (call: { ctx: Ctx }) => any): any;
    mutation(run: (call: { ctx: Ctx; input: any }) => any): any;
  }
  export const initTRPC: {
    context<Context>(): {
      create(): {
        router(procedures: object): any;
        readonly procedure: Procedure<Context extends (...input: any) => infer Ctx ? Ctx : Context>;
      };
    };
  };
  export const TRPCError: any;
}
declare module "@trpc/server/adapters/standalone" {
  export type CreateHTTPContextOptions = any;
  export const createHTTPServer: any;
}
declare module "astro" {
  export type APIRoute = any;
  export type MiddlewareHandler = any;
}
declare module "elysia" {
  export class Elysia<Derived = {}> {
    constructor(options?: any);
    derive<More>(run: (context: any) => More): Elysia<Derived & More>;
    onBeforeHandle(run: (context: Derived & { status: any }) => any): this;
    get(path: string, run: (context: Derived) => any): this;
    group(path: string, run: (group: Elysia<Derived>) => any): this;
    listen(port: number): this;
  }
}
declare module "graphql";
declare module "h3" {
  export type H3Event = any;
  export const H3: any;
  export const createError: any;
  export const defineEventHandler: any;
  export const serve: any;
}
declare module "nitro";
declare module "nitro/h3" {
  export type H3Event = any;
  export const defineHandler: any;
  export const HTTPError: any;
}
declare module "rate-limiter-flexible";
declare module "react-router" {
  export type MiddlewareFunction<T> = any;
  export const Outlet: any;
  export const RouterContextProvider: any;
  export function createContext<T>(): { readonly defaultValue?: T };
}
declare module "socket.io";
declare module "solid-js";
declare module "solid-js/web";
declare module "virtual:react-router/server-build";
declare module "ws" {
  type Request = import("node:http").IncomingMessage;
  export class WebSocketServer {
    constructor(options: object);
    on(event: "connection", run: (ws: any, req: Request) => void): void;
    emit(event: "connection", ws: any, req: Request): void;
    handleUpgrade(req: Request, socket: any, head: any, done: (ws: any) => void): void;
  }
}
declare const defineNitroPlugin: any;
declare const defineNuxtConfig: any;
interface ImportMeta {
  readonly prerender: boolean;
}
`;

interface Manifest {
  readonly name: string;
  readonly private?: boolean;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
}

class PackageCheckError extends Error {}

function run(command: string, args: readonly string[], cwd: string): string {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PWD: cwd },
  });
  const output = `${result.stdout}${result.stderr}`.trim();
  if (result.status !== 0)
    throw new PackageCheckError(`${command} ${args.join(" ")} failed:\n${output}`);
  return output;
}

/**
 * Writes every `ts` and `tsx` block of the tracked Markdown files to a file of its own, on the same lines as
 * in the page, so that a compiler error names the page and the line. A block that starts with its file's
 * name, as in `// hopwalk.ts` or `// lib/visitor.ts`, gets that name, so that the other blocks of the same
 * page can import it.
 */
function writeExamples(folder: string): number {
  let count = 0;
  for (const page of run("git", ["ls-files", "*.md"], root).split("\n")) {
    if (lstatSync(path.join(root, page)).isSymbolicLink()) continue;
    const text = readFileSync(path.join(root, page), "utf8");
    for (const { 1: type, 2: code = "", index } of text.matchAll(/^```(tsx?)\n(.*?)^```$/gms)) {
      count += 1;
      const name = /^\/\/ (\S+\.tsx?)\n/.exec(code)?.[1] ?? `${count}.${type}`;
      const file = path.join(folder, page, name);
      if (existsSync(file))
        throw new PackageCheckError(
          `${page} has two examples named ${name}; give one of them another name`,
        );
      mkdirSync(path.dirname(file), { recursive: true });
      const linesBefore = text.slice(0, index).split("\n").length;
      writeFileSync(file, "\n".repeat(linesBefore) + code);
    }
  }
  return count;
}

/** Compares the codes in each section of `docs/reference/codes.md` with the ones the packages export. */
function checkCodes(app: string): void {
  const load = createRequire(path.join(app, "package.json"));
  const { AnomalyCode, ConfigErrorCode, StopReason, WarningCode } = load("hopwalk");
  const { CloudflareAnomalyCode } = load("@hopwalk/proxy-cloudflare");
  const sections: Record<string, object> = {
    Anomalies: { ...AnomalyCode, ...CloudflareAnomalyCode },
    "Stop reasons": StopReason,
    Warnings: WarningCode,
    "Configuration errors": ConfigErrorCode,
  };
  const page = readFileSync(path.join(root, "docs", "reference", "codes.md"), "utf8");
  const troubleshooting = readFileSync(
    path.join(root, "docs", "guides", "troubleshooting.md"),
    "utf8",
  );
  for (const [title, codes] of Object.entries(sections)) {
    const section = page.split(/^## /m).find((text) => text.startsWith(`${title}\n`)) ?? "";
    const listed = Array.from(section.matchAll(/^\| `([A-Z_]+)`/gm), ([, code]) => code);
    const exported: unknown[] = Object.values(codes);
    const missing = exported.filter((code) => !listed.includes(code as string));
    const unknown = listed.filter((code) => !exported.includes(code));
    if (missing.length > 0 || unknown.length > 0)
      throw new PackageCheckError(
        `docs/reference/codes.md, "${title}": not listed: ${missing.join(", ") || "none"}; listed, but not a code: ${unknown.join(", ") || "none"}`,
      );
    const unlinkable = listed.filter((code) =>
      title === "Stop reasons"
        ? !troubleshooting.includes(`\n### \`${code}\`\n`)
        : !section.includes(`\n| \`${code}\` <a name="${code?.toLowerCase()}"></a>`),
    );
    if (unlinkable.length > 0)
      throw new PackageCheckError(
        `"${title}": the links that hopwalk prints lead nowhere for ${unlinkable.join(", ")}: a stop reason needs its heading in docs/guides/troubleshooting.md, any other code its anchor in docs/reference/codes.md`,
      );
  }
}

function manifestOf(folder: string): Manifest {
  return JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8"));
}

function link(target: string, modules: string, name: string): void {
  const place = path.join(modules, name);
  mkdirSync(path.dirname(place), { recursive: true });
  symlinkSync(target, place, "junction");
}

/**
 * Packs the published packages and installs them for the app, each in a `node_modules` folder of its
 * own that holds, beside it, the packages it declares and no other. A framework that an adapter declares
 * as a peer is the app's own. Returns their names.
 */
function install(work: string, app: string): string[] {
  const installed = new Map<string, string>();
  for (const folder of readdirSync(path.join(root, "packages"))) {
    const source = path.join(root, "packages", folder);
    const { name, private: unpublished } = manifestOf(source);
    if (unpublished) continue;
    const tarball = path.join(work, `${folder}.tgz`);
    run("pnpm", ["pack", "--out", tarball], source);
    const target = path.join(work, "packed", folder, "node_modules", name);
    mkdirSync(target, { recursive: true });
    run("tar", ["-xzf", tarball, "-C", target, "--strip-components=1"], work);
    installed.set(name, target);
  }
  for (const [name, target] of installed) {
    const { dependencies, peerDependencies } = manifestOf(target);
    for (const needed of Object.keys({ ...dependencies, ...peerDependencies })) {
      const framework = path.join(tests, "node_modules", needed);
      const found =
        installed.get(needed) ??
        (dependencies?.[needed] === undefined && existsSync(framework) ? framework : undefined);
      if (found === undefined)
        throw new PackageCheckError(
          `${name} needs ${needed}, which is neither a package of ours nor a peer that packages/tests declares`,
        );
      link(found, target.slice(0, -name.length), needed);
    }
  }
  for (const name of Object.keys(manifestOf(tests).devDependencies ?? {}))
    link(
      installed.get(name) ?? path.join(tests, "node_modules", name),
      path.join(app, "node_modules"),
      name,
    );
  return [...installed.keys()];
}

function check(work: string): { packages: number; examples: number } {
  const app = path.join(work, "app");
  const packages = install(work, app);
  writeFileSync(path.join(app, "package.json"), JSON.stringify({ type: "module" }));
  mkdirSync(path.join(app, "src"));
  copyFileSync(path.join(tests, "test", "consumer", "app.ts"), path.join(app, "src", "app.ts"));
  writeFileSync(
    path.join(app, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2024",
        lib: ["ES2024"],
        module: "NodeNext",
        moduleResolution: "NodeNext",
        types: ["node"],
        strict: true,
        declaration: true,
        outDir: "out",
        rootDir: "src",
      },
      files: ["src/app.ts"],
    }),
  );
  const examples = writeExamples(path.join(app, "examples"));
  writeFileSync(path.join(app, "examples", "not-installed.d.ts"), notInstalled);
  writeFileSync(
    path.join(app, "examples", "tsconfig.json"),
    JSON.stringify({
      extends: "../tsconfig.json",
      compilerOptions: {
        declaration: false,
        noEmit: true,
        rootDir: ".",
        experimentalDecorators: true, // which NestJS needs
        // The alias that a new Next.js app has.
        paths: { "@/*": ["./docs/frameworks/nextjs.md/*.ts"] },
      },
      files: [],
      include: ["."],
      exclude: [...untypedPages, "untyped.d.ts"],
    }),
  );
  writeFileSync(path.join(app, "examples", "untyped.d.ts"), untyped);
  writeFileSync(
    path.join(app, "examples", "untyped.json"),
    JSON.stringify({
      extends: "../tsconfig.json",
      compilerOptions: {
        declaration: false,
        noEmit: true,
        rootDir: ".",
        lib: ["ES2024", "DOM"],
        module: "ESNext",
        moduleResolution: "Bundler",
        jsx: "preserve",
        noImplicitAny: false, // since the frameworks are untyped
      },
      files: ["untyped.d.ts"],
      include: untypedPages.map((page) => `${page}/**/*`),
    }),
  );
  const tsc = path.join(root, "node_modules", "typescript", "bin", "tsc");
  try {
    run(process.execPath, [tsc, "-p", app], app);
  } catch (error) {
    if (error instanceof PackageCheckError && error.message.includes("cannot be named"))
      throw new PackageCheckError(`${error.message}\n${unnameable}`);
    throw error;
  }
  run(process.execPath, [tsc, "-p", path.join(app, "examples")], app);
  run(process.execPath, [tsc, "-p", path.join(app, "examples", "untyped.json")], app);
  const declarations = readFileSync(path.join(app, "out", "app.d.ts"), "utf8");
  const deep = declarations.match(/import\("(?:\.|\/|[^"]*node_modules)[^"]*"\)\.\w+/g);
  if (deep !== null)
    throw new PackageCheckError(
      `app.d.ts reaches into a package's files, which an app elsewhere cannot resolve:\n${deep.join("\n")}\n${unnameable}`,
    );
  run(process.execPath, [path.join(app, "out", "app.js")], app);

  checkCodes(app);

  writeFileSync(
    path.join(app, "load.js"),
    `import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
for (const name of ${JSON.stringify(packages)}) {
  const imported = Object.keys(await import(name)).sort().join();
  const required = Object.keys(require(name)).sort().join();
  if (imported === "" || imported !== required)
    throw new Error(name + " exports " + JSON.stringify(imported) + " by import and " + JSON.stringify(required) + " by require");
}`,
  );
  run(process.execPath, [path.join(app, "load.js")], app);
  return { packages: packages.length, examples };
}

const work = mkdtempSync(path.join(tmpdir(), "hopwalk-package-"));
try {
  const { packages, examples } = check(work);
  console.log(
    `package check: ${packages} packages load by import and by require; an app compiles against them with declarations and runs; ${examples} examples in the documentation compile`,
  );
} catch (error) {
  if (!(error instanceof PackageCheckError)) throw error;
  console.error(`package check: ${error.message}`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
