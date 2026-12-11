// Shared ESLint flat config for every Mahol package (TypeScript, no framework).
// Formatting is Prettier's job; eslint-config-prettier turns off conflicting rules.
import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

/** Paths no package should ever lint (build output, generated code). */
export const ignores = [
  "**/node_modules/**",
  "**/.next/**",
  "**/.turbo/**",
  "**/dist/**",
  "**/coverage/**",
  "**/playwright-report/**",
  "**/test-results/**",
  "**/next-env.d.ts",
  "**/*.generated.*",
  "**/database.types.ts",
];

/**
 * Project rules shared by the plain and the Next.js presets.
 * @type {import("eslint").Linter.Config}
 */
export const projectRules = {
  files: ["**/*.{js,mjs,cjs,ts,mts,cts,tsx,jsx}"],
  rules: {
    eqeqeq: ["error", "always", { null: "ignore" }],
    "no-console": ["warn", { allow: ["warn", "error"] }],
    "no-var": "error",
    "prefer-const": "error",
    "@typescript-eslint/consistent-type-imports": [
      "error",
      { prefer: "type-imports", fixStyle: "inline-type-imports" },
    ],
    "@typescript-eslint/no-unused-vars": [
      "error",
      { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
    ],
  },
};

/**
 * Tooling files run by Node: console output is their interface.
 * @type {import("eslint").Linter.Config}
 */
export const nodeScripts = {
  files: ["**/*.config.{js,mjs,cjs,ts,mts}", "**/scripts/**", "**/ci/**", "e2e/**"],
  languageOptions: { globals: { ...globals.node } },
  rules: { "no-console": "off" },
};

export default defineConfig([
  globalIgnores(ignores),
  js.configs.recommended,
  tseslint.configs.recommended,
  projectRules,
  nodeScripts,
  prettier,
]);
