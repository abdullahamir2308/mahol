/** @type {import('@ladle/react').UserConfig} */
export default {
  stories: ["src/**/*.stories.tsx"],
  outDir: "dist/ladle",
  // Static assets (none needed) and a fixed port so scripts/screenshots.mjs and a11y-stories.mjs can find it.
  port: 61000,
  previewPort: 61001,
  viteConfig: ".ladle/vite.config.mjs",
  addons: {
    // Ladle's own axe panel is on by default; keep it, it shows live violations while designing.
    a11y: { enabled: true },
    rtl: { enabled: true, defaultState: false },
    width: { enabled: true, options: { xsmall: 360, small: 390, medium: 768 }, defaultState: 390 },
    theme: { enabled: false },
    ladle: { enabled: false },
    mode: { enabled: true },
    source: { enabled: true },
    control: { enabled: false },
    action: { enabled: false },
  },
};
