import { defineConfig } from "vitest/config";

// Unit tests: no database needed.
export default defineConfig({
  test: {
    include: ["test/unit/**/*.test.ts"],
    environment: "node",
  },
});
