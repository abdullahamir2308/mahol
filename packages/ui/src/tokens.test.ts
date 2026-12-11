// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderThemeCss } from "../scripts/theme-css.ts";
import { color, colorDark, contrast, radius, space, touchTarget } from "../tokens";

const AA_TEXT = 4.5;
const AA_NON_TEXT = 3;

describe("token values (design.md 2.2)", () => {
  it("matches the confirmed palette", () => {
    expect(color).toEqual({
      canvas: "#FBF6EE",
      sand: "#EFE9DF",
      line: "#DDD3C4",
      surface: "#FFFFFF",
      ink: "#17141F",
      muted: "#5A5566",
      accent: "#F04A22",
      accentText: "#C2381B",
      accentTint: "#FDE6DE",
    });
    expect(colorDark).toEqual({ canvas: "#17141F", text: "#FBF6EE" });
  });

  it("uses the 4px spacing scale and the documented radii", () => {
    expect(space).toEqual([4, 8, 12, 16, 24, 32, 48]);
    expect(radius.input).toBe(10);
    expect(radius.card).toBe(16);
    expect(radius.pill).toBe(999);
    expect(radius.sheet).toBeGreaterThanOrEqual(16);
    expect(radius.sheet).toBeLessThanOrEqual(20);
    expect(touchTarget).toBe(44);
  });
});

describe("WCAG AA contrast of every text/background pair the components use", () => {
  const textPairs: [string, string, string][] = [
    ["ink on canvas (body)", color.ink, color.canvas],
    ["ink on surface (cards)", color.ink, color.surface],
    ["ink on sand (badges, chips)", color.ink, color.sand],
    ["muted on canvas (captions)", color.muted, color.canvas],
    ["muted on surface", color.muted, color.surface],
    ["muted on sand", color.muted, color.sand],
    ["cream on ink (primary button, toast)", color.canvas, color.ink],
    ["sand on ink (toast description)", color.sand, color.ink],
    ["accent-text on canvas (links, errors)", color.accentText, color.canvas],
    ["accent-text on surface", color.accentText, color.surface],
    ["accent-text on accent-tint (accent badge)", color.accentText, color.accentTint],
    ["cream on accent-text (destructive button)", color.canvas, color.accentText],
    ["ink on accent (nav count badge)", color.ink, color.accent],
    ["dark theme text on dark canvas", colorDark.text, colorDark.canvas],
  ];
  it.each(textPairs)("%s >= 4.5:1", (_name, fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it("documents the combinations that must NOT be used for text", () => {
    // Bright accent is for graphics only; white on accent and accent-text on sand fail AA.
    expect(contrast(color.accent, color.canvas)).toBeLessThan(AA_TEXT);
    expect(contrast("#FFFFFF", color.accent)).toBeLessThan(AA_TEXT);
    expect(contrast(color.accentText, color.sand)).toBeLessThan(AA_TEXT);
  });

  it("graphics and focus indicators are >= 3:1 (WCAG 1.4.11)", () => {
    expect(contrast(color.accent, color.canvas)).toBeGreaterThanOrEqual(AA_NON_TEXT); // focus ring, rings, dots
    expect(contrast(color.accent, color.surface)).toBeGreaterThanOrEqual(AA_NON_TEXT);
    expect(contrast(color.accent, color.ink)).toBeGreaterThanOrEqual(AA_NON_TEXT); // focus ring on ink buttons
    expect(contrast(color.muted, color.surface)).toBeGreaterThanOrEqual(AA_NON_TEXT); // input border
    expect(contrast(color.muted, color.canvas)).toBeGreaterThanOrEqual(AA_NON_TEXT);
    // `line` is decorative only (card outlines): it is intentionally below 3:1 and never the only cue.
    expect(contrast(color.line, color.surface)).toBeLessThan(AA_NON_TEXT);
  });
});

describe("theme.css", () => {
  it("is generated from tokens.ts (run `pnpm --filter @mahol/ui build:theme` if this fails)", async () => {
    const onDisk = readFileSync(fileURLToPath(new URL("../theme.css", import.meta.url)), "utf8");
    expect(onDisk).toBe(await renderThemeCss());
  });

  it("exposes every colour and radius token and resets Tailwind's defaults", async () => {
    const css = await renderThemeCss();
    for (const [key, value] of Object.entries(color)) {
      const name = key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      // Prettier lowercases hex colours in CSS.
      expect(css).toContain(`--color-${name}: ${value.toLowerCase()};`);
    }
    for (const [key, value] of Object.entries(radius))
      expect(css).toContain(`--radius-${key}: ${value}px;`);
    expect(css).toContain("--color-*: initial;");
    expect(css).toContain("--radius-*: initial;");
    expect(css).toContain('[data-theme="dark"]');
  });
});
