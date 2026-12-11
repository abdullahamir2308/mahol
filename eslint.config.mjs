// Lints only files that live at the repo root. Every workspace package has its own config.
import { defineConfig, globalIgnores } from "eslint/config";
import base from "./packages/config/eslint/base.mjs";

export default defineConfig([
  globalIgnores([
    "apps/**",
    "packages/**",
    "e2e/**",
    "infra/**",
    "supabase/**",
    "docs/**",
    "brand/**",
  ]),
  base,
]);
