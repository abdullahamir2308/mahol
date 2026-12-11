import { defineConfig } from "vitest/config";

// Workspace entry for editors and `pnpm exec vitest` from the repo root.
// CI and `pnpm test` run each package's own `vitest run` through Turborepo instead.
export default defineConfig({
  test: {
    projects: ["apps/*/vitest.config.{mts,mjs}", "packages/*/vitest.config.{mts,mjs}"],
  },
});
