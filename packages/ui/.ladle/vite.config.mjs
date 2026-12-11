import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// Tailwind v4 through its Vite plugin; styles live in src/stories/ladle.css (imports the Mahol preset).
export default defineConfig({
  plugins: [tailwindcss()],
});
