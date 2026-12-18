import { vitestPreset } from "@mahol/config/vitest";
import { defineConfig } from "vitest/config";

const preset = vitestPreset({
  environment: "jsdom",
  setupFiles: ["./vitest.setup.ts"],
  include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.ts"],
});

export default defineConfig({
  ...preset,
  // Vite 8 transforms with Oxc (the esbuild option is ignored).
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    ...preset.test,
    css: false,
    // Radix + next-intl first-render work makes the first test in a file slow on CI.
    testTimeout: 15000,
  },
});
