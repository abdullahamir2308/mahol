import { vitestPreset } from "@mahol/config/vitest";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  ...vitestPreset({ environment: "node" }),
  // tsconfig keeps JSX as "preserve" for Next.js; Vite 8 (Oxc) honours that, so compile JSX here.
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
});
