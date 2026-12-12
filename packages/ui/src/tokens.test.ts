// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderThemeCss } from "../scripts/theme-css.ts";
import {
  CATEGORY_TINT_BY_SLUG,
  color,
  colorDark,
  contrast,
  radius,
  shadow,
  space,
  touchTarget,
  typeScale,
} from "../tokens";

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
      cat: {
        sports: "#E3ECDF",
        travel: "#DCE8EC",
        tech: "#E6E3F0",
        gaming: "#ECE0E6",
        bikes: "#EDE5D6",
        womens: "#F2E4D8",
      },
    });
    expect(colorDark).toEqual({ canvas: "#17141F", text: "#FBF6EE" });
  });

  it("uses the 4px spacing scale and the documented radii (design.md 2.7.2)", () => {
    expect(space).toEqual([4, 8, 12, 16, 24, 32, 48]);
    expect(radius).toEqual({
      input: 12,
      thumb: 14,
      tile: 16,
      card: 20,
      sheet: 20,
      hero: 24,
      pill: 999,
    });
    expect(touchTarget).toBe(44);
  });

  it("has exactly one shadow, for floating elements", () => {
    expect(shadow).toEqual({ float: "0 8px 24px rgb(23 20 31 / 0.10)" });
  });

  it("type scale matches design.md 2.7.3", () => {
    expect(typeScale.display).toEqual({
      size: 32,
      line: 38,
      weight: 700,
      desktop: { size: 44, line: 52 },
    });
    expect(typeScale.title.desktop).toEqual({ size: 32, line: 40 });
    expect(typeScale["card-title"]).toMatchObject({ size: 17, line: 22, weight: 600 });
    expect(typeScale.body).toEqual({ size: 16, line: 24, weight: 400 });
    expect(typeScale.meta).toEqual({ size: 14, line: 20, weight: 500 });
    expect(typeScale.caption).toEqual({ size: 13, line: 18, weight: 500 });
  });

  it("maps every launch category slug to a tint", () => {
    for (const slug of [
      "sports",
      "travel-trips",
      "tech-startups",
      "gaming-esports",
      "bikes-cars",
      "womens-circles",
    ])
      expect(color.cat[CATEGORY_TINT_BY_SLUG[slug]!]).toMatch(/^#[0-9A-F]{6}$/);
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
    ...Object.entries(color.cat).flatMap(([name, tint]): [string, string, string][] => [
      [`ink on category tint ${name}`, color.ink, tint],
      [`muted on category tint ${name}`, color.muted, tint],
    ]),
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
      if (typeof value === "string")
        expect(css).toContain(`--color-${name}: ${value.toLowerCase()};`);
      else
        for (const [sub, hex] of Object.entries(value))
          expect(css).toContain(`--color-${name}-${sub}: ${hex.toLowerCase()};`);
    }
    expect(css).toContain("--shadow-float: 0 8px 24px rgb(23 20 31 / 0.1);");
    expect(css).toContain("--shadow-*: initial;");
    for (const name of Object.keys(typeScale)) expect(css).toContain(`@utility text-${name} {`);
    for (const [key, value] of Object.entries(radius))
      expect(css).toContain(`--radius-${key}: ${value}px;`);
    expect(css).toContain("--color-*: initial;");
    expect(css).toContain("--radius-*: initial;");
    expect(css).toContain('[data-theme="dark"]');
  });
});
