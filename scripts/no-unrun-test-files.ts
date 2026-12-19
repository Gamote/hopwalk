// every-test-file-runs: every tracked test file under packages/ is matched by the Vitest
// configuration, so a file outside its include patterns cannot sit silent. Type tests
// (`*.test-d.ts`) belong to the type check and are left out.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");

const tracked = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "packages/*.test.ts"],
  { cwd: root, encoding: "utf8" },
)
  .split("\0")
  .filter((path) => path !== "");

const listed = new Set(
  execFileSync("pnpm", ["exec", "vitest", "list", "--filesOnly"], { cwd: root, encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== ""),
);

const unrun = tracked
  .filter((path) => !listed.has(path))
  .map((path) => `every-test-file-runs: ${path} is matched by no Vitest include pattern`);

if (unrun.length > 0) {
  console.error(unrun.join("\n"));
  process.exit(1);
}
console.log(`every-test-file-runs: ${tracked.length} test files, each run by Vitest`);
