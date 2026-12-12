import { vitestPreset } from "@mahol/config/vitest";
import { defineConfig } from "vitest/config";

const preset = vitestPreset({ environment: "node" });

export default defineConfig({
  ...preset,
  test: {
    ...preset.test,
    coverage: {
      provider: "v8",
      // The plan rules (W1.6) are the business logic the product relies on: keep them above 90%.
      // Thresholds apply when tests run with --coverage (`pnpm --filter @mahol/core test` does).
      include: ["src/plans*.ts"],
      exclude: ["src/**/*.test.ts"],
      reporter: ["text", "json-summary"],
      thresholds: { lines: 90, statements: 90, functions: 90, branches: 85 },
    },
  },
});
