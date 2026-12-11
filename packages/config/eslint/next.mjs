// ESLint flat config for the Next.js app and any React package (packages/ui).
// Composes Next's own flat presets with the shared Mahol rules.
import prettier from "eslint-config-prettier";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";
import { defineConfig, globalIgnores } from "eslint/config";
import { ignores, nodeScripts, projectRules } from "./base.mjs";

export default defineConfig([
  globalIgnores(ignores),
  nextVitals,
  nextTypescript,
  projectRules,
  nodeScripts,
  prettier,
]);
