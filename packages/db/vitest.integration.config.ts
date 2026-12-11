import { defineConfig } from "vitest/config";

// Integration tests: need the local Supabase stack (`pnpm --filter @mahol/db db:start`).
export default defineConfig({
  test: {
    include: ["test/integration/**/*.test.ts"],
    environment: "node",
    globalSetup: ["test/integration/global-setup.ts"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
