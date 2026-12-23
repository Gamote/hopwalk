import { expectTypeOf, test } from "vitest";
import { ipRanges, proxy, secretHeader } from "./index.js";

const fromEnvironment = "3f9c1b7e5a2d4860" as string | undefined;
const reads = { header: "x-cdn-client" } as const;

test("secretHeader takes one secret or a list, each of which can be missing, and is named after its header", () => {
  const checked = secretHeader("x-origin-secret", fromEnvironment);
  expectTypeOf<(typeof checked)["name"]>().toEqualTypeOf<"x-origin-secret">();
  secretHeader("x-origin-secret", "3f9c1b7e5a2d4860");
  secretHeader("x-origin-secret", undefined);
  secretHeader("x-origin-secret", [fromEnvironment, fromEnvironment]);
  secretHeader("x-origin-secret", ["3f9c1b7e5a2d4860"] as readonly string[]);
  // @ts-expect-error the secret itself, not a promise of it
  secretHeader("x-origin-secret", Promise.resolve("3f9c1b7e5a2d4860"));
  // @ts-expect-error the secret itself, not a function that returns it
  secretHeader("x-origin-secret", () => fromEnvironment);
  // @ts-expect-error a secret is text
  secretHeader("x-origin-secret", 4711);
  // @ts-expect-error the header comes first
  secretHeader(fromEnvironment, "x-origin-secret");
  // @ts-expect-error the secret is left out
  secretHeader("x-origin-secret");
});

test("secretHeader stands alone in trust, or in a list", () => {
  const secret = secretHeader("x-origin-secret", fromEnvironment);
  proxy({ name: "a", trust: secret, reads });
  proxy({ name: "b", trust: [ipRanges(["192.0.2.0/24"]), secret], reads });
  proxy({ name: "c", trust: [secret, secretHeader("x-other-secret", fromEnvironment)], reads });
  proxy({
    name: "d",
    // @ts-expect-error two secrets for one header would both be needed; a list of secrets needs one of them
    trust: [secret, secretHeader("x-origin-secret", fromEnvironment)],
    reads,
  });
});
