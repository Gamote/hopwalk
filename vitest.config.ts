import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Our packages come from beside this file, not through pnpm's links. `pnpm test:mutation` plants
    // its mistakes in a copy of the repository, where those links still lead to the original.
    alias: [
      {
        find: /^(?:@hopwalk\/(.+)|(hopwalk))$/,
        replacement: `${import.meta.dirname}/packages/$1$2/src/index.ts`,
      },
    ],
  },
  test: {
    include: ["packages/*/{src,test}/**/*.test.ts"],
    allowOnly: false,
    // Information for a review, never a gate: `pnpm test:coverage [since]`.
    coverage: { reporter: ["text"] },
  },
});
