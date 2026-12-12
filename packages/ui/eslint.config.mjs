import next from "@mahol/config/eslint/next";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([
  // Ladle build output and generated screenshots are not source.
  globalIgnores(["dist/**", "__screenshots__/**"]),
  next,
  {
    // Ladle stories are `export default { title }` by convention, and use inline demo content.
    files: ["**/*.stories.tsx", "src/stories/**"],
    rules: { "@next/next/no-img-element": "off", "import/no-anonymous-default-export": "off" },
  },
  {
    // UI components render <img> for user photos and activity photos (lazy, sized by the host app).
    files: ["src/components/**"],
    rules: { "@next/next/no-img-element": "off" },
  },
]);
