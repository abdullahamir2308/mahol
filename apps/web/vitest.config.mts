import { vitestPreset } from "@mahol/config/vitest";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const preset = vitestPreset({ environment: "node" });
const INTEGRATION = "**/*.integration.test.ts";

// What both projects share. Written out once and not inherited (`extends: true`): Vitest concatenates
// array options such as `include`, so an inheriting project would run every test file a second time.
const shared = {
  // tsconfig keeps JSX as "preserve" for Next.js; Vite 8 (Oxc) honours that, so compile JSX here.
  oxc: { jsx: { runtime: "automatic" as const } },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
      // The marker package throws outside Next.js; see tests/stubs/server-only.ts.
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
};

export default defineConfig({
  test: {
    projects: [
      // Everything that runs without a database: in parallel.
      {
        ...shared,
        test: { ...preset.test, name: "unit", exclude: [...preset.test.exclude, INTEGRATION] },
      },
      // The files that talk to the local Supabase stack (E2E_SUPABASE=1; they skip themselves without
      // it). They all act as the same few seeded users on one database and assume they have those users
      // to themselves (for example "a stranger shares no plan with the host"), and the local Auth
      // sends one sign-in code per phone every few seconds. So they take turns: a file's data never
      // changes under another, and no two files ask for the same code at once. They take seconds.
      {
        ...shared,
        test: {
          ...preset.test,
          name: "integration",
          include: [INTEGRATION],
          fileParallelism: false,
        },
      },
    ],
  },
});
