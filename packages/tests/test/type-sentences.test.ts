import { spawnSync } from "node:child_process";
import {
  globSync,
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
import { afterAll, describe, expect, it } from "vitest";

// `@ts-expect-error` passes on any error. This compiles every type test (`*.test-d.ts`)
// without its directives and checks that each mistake fails on its own line, never for a missing
// name, module or export (a misspelt or lost import passes the directive while testing nothing),
// and that the compiler says what the library promises it says.

const root = path.join(import.meta.dirname, "..", "..", "..");
const packages = readdirSync(path.join(root, "packages")).map((name) => `packages/${name}`);
const typeTests = globSync("packages/*/src/**/*.test-d.ts", { cwd: root }).sort();
const tsc = path.join(
  path.dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
  "bin",
  "tsc",
);
const DIRECTIVE = /^\s*\/\/ @ts-expect-error\b/;
const DIAGNOSTIC = /^(.+)\((\d+),\d+\): error (TS\d+): (.*)$/;
// Cannot find name (2304, 2552), cannot find module (2307), no exported member (2305, 2724).
const MISSING_NAME_ERRORS = new Set(["TS2304", "TS2552", "TS2307", "TS2305", "TS2724"]);

const SENTENCES = [
  "hopwalk: the proxy tls-edge has a check that reads input.request as a type the settings do not declare",
  "hopwalk: the proxy fastify-edge has a check that reads input.request as a type the settings do not declare",
  "hopwalk: the name acme is used twice; proxies and credential checks share one name space",
  "hopwalk: two credential checks are named token",
  // The compiler prints a quote inside a message type as \".
  'hopwalk: \\"connection\\" is the name via gives the connection itself',
  "hopwalk: two IpRanges in one list would admit only addresses in both",
  "hopwalk: a trust list holds one or more credential(...) values",
  "hopwalk: a trust list needs something in it",
  "hopwalk: token is declared twice",
  "hopwalk: give a reason, not an empty text",
  "hopwalk: a size is a whole number from 1 to 32",
  "hopwalk: a size is a whole number from 1 to 128",
  // The option that is misspelt, not the name beside it.
  "'trusts' does not exist in type",
  "'trustt' does not exist in type",
  "'trusst' does not exist in type",
  "hopwalk (express adapter): the settings declare a request type that Express does not pass",
  "hopwalk (fastify adapter): the settings declare a request type that Fastify does not pass",
  "hopwalk (hono adapter): the settings declare a request type that Hono does not pass",
  "hopwalk (koa adapter): the settings declare a request type that Koa does not pass",
];

/** The file without its directives, and the line each directive guarded, counted from 1 in that text. */
function withoutDirectives(source: string): { text: string; guarded: number[] } {
  const kept: string[] = [];
  const guarded: number[] = [];
  for (const line of source.split("\n")) {
    if (DIRECTIVE.test(line)) guarded.push(kept.length + 1);
    else kept.push(line);
  }
  return { text: kept.join("\n"), guarded };
}

/** Each diagnostic of `tsc --pretty false`: its file, its line, its code, and its message with the lines that continue it. */
function diagnosticsOf(
  output: string,
): { file: string; line: number; code: string; message: string }[] {
  const found: { file: string; line: number; code: string; message: string }[] = [];
  for (const line of output.split("\n")) {
    const match = DIAGNOSTIC.exec(line);
    if (match)
      found.push({
        file: match[1] as string,
        line: Number(match[2]),
        code: match[3] as string,
        message: match[4] as string,
      });
    else if (line.startsWith(" ") && found.length > 0)
      (found.at(-1) as { message: string }).message += `\n${line.trim()}`;
  }
  return found;
}

/** The text with every relative import made absolute, from the folder the original file is in. */
function withAbsoluteImports(text: string, folder: string): string {
  return text.replaceAll(
    /(from ")(\.{1,2}\/[^"]+)(")/g,
    (_, start: string, specifier: string, end: string) =>
      `${start}${path.join(folder, specifier)}${end}`,
  );
}

// The copies compile outside the repository, their imports of the library made absolute; the
// packages they import resolve through links to the repository's node_modules folders.
const work = mkdtempSync(path.join(tmpdir(), "hopwalk-type-sentences-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe("the compile-time guarantees", () => {
  it("fail on exactly the lines they guard, with the sentences the library promises", () => {
    expect(typeTests.length).toBeGreaterThan(0);
    for (const folder of [".", ...packages]) {
      mkdirSync(path.join(work, folder), { recursive: true });
      symlinkSync(
        path.join(root, folder, "node_modules"),
        path.join(work, folder, "node_modules"),
        "dir",
      );
    }
    writeFileSync(path.join(work, "package.json"), JSON.stringify({ type: "module" }));
    const guardedBy = new Map<string, number[]>();
    for (const file of typeTests) {
      const { text, guarded } = withoutDirectives(readFileSync(path.join(root, file), "utf8"));
      guardedBy.set(file, guarded);
      mkdirSync(path.join(work, path.dirname(file)), { recursive: true });
      writeFileSync(
        path.join(work, file),
        withAbsoluteImports(text, path.join(root, path.dirname(file))),
      );
    }
    writeFileSync(
      path.join(work, "tsconfig.json"),
      JSON.stringify({
        extends: path.join(root, "tsconfig.json"),
        // The copies and the library sit in different folders, under no common root but the drive's.
        compilerOptions: { types: ["node"], rootDir: path.parse(work).root },
        files: typeTests,
      }),
    );
    const run = spawnSync(process.execPath, [tsc, "-p", "tsconfig.json", "--pretty", "false"], {
      cwd: work,
      encoding: "utf8",
    });
    expect(run.stderr).toBe("");
    const diagnostics = diagnosticsOf(run.stdout);

    const elsewhere = diagnostics.filter((diagnostic) => !guardedBy.has(diagnostic.file));
    expect(elsewhere).toEqual([]);
    const missingName = diagnostics.filter((diagnostic) =>
      MISSING_NAME_ERRORS.has(diagnostic.code),
    );
    expect(missingName).toEqual([]);
    for (const [file, guarded] of guardedBy) {
      const failing = new Set(
        diagnostics
          .filter((diagnostic) => diagnostic.file === file)
          .map((diagnostic) => diagnostic.line),
      );
      expect(
        [...failing].sort((a, b) => a - b),
        file,
      ).toEqual(guarded);
    }

    const messages = diagnostics.map((diagnostic) => diagnostic.message).join("\n");
    for (const sentence of SENTENCES) expect(messages, sentence).toContain(sentence);
  }, 120_000);
});
