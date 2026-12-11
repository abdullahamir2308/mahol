// Shared Vitest preset. Use it from a package's vitest.config.ts:
//
//   import { defineConfig } from "vitest/config";
//   import { vitestPreset } from "@mahol/config/vitest";
//   export default defineConfig(vitestPreset({ environment: "node" }));
//
// React packages pass `environment: "jsdom"` and install jsdom themselves.

/**
 * @param {{
 *   environment?: "node" | "jsdom" | "happy-dom";
 *   include?: string[];
 *   exclude?: string[];
 *   setupFiles?: string[];
 * }} [options]
 */
export function vitestPreset(options = {}) {
  const {
    environment = "node",
    include = ["**/*.{test,spec}.{js,mjs,ts,mts,tsx}"],
    exclude = ["**/node_modules/**", "**/.next/**", "**/dist/**", "**/e2e/**"],
    setupFiles = [],
  } = options;

  return {
    test: {
      environment,
      include,
      exclude,
      setupFiles,
      // A package with no tests yet must not fail `turbo run test`.
      passWithNoTests: true,
      clearMocks: true,
      restoreMocks: true,
    },
  };
}
