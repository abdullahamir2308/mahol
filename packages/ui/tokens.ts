/**
 * Mahol design tokens. Single source of truth for colour, spacing, radius, type and touch targets.
 * Values come from docs/design.md section 2.2 (sampled from Abdullah's brand assets in brand/).
 *
 * - `theme.css` (the Tailwind v4 theme) is GENERATED from this file: `pnpm --filter @mahol/ui build:theme`.
 *   A test fails when the two drift apart.
 * - Phase 3 (Expo) imports this file directly, so it stays dependency-free.
 */

export const color = {
  /** App background (cream). */
  canvas: "#FBF6EE",
  /** Secondary background, grouped sections, skeletons. */
  sand: "#EFE9DF",
  /** Borders, dividers, card outlines. */
  line: "#DDD3C4",
  /** Cards and sheets. */
  surface: "#FFFFFF",
  /** Text, primary buttons (ink fill + cream text), icons. ~17:1 on canvas. */
  ink: "#17141F",
  /** Secondary text and captions. ~6.7:1 on canvas. */
  muted: "#5A5566",
  /**
   * The open ring, "spots left" dots, active indicators, focus ring, large numbers, icons.
   * ~3.4:1 on canvas: NOT for body text or small labels. Never white text on it. Ink text on accent is ~5:1.
   */
  accent: "#F04A22",
  /** Links and small accent text on cream (~5:1). */
  accentText: "#C2381B",
  /** Accent badge background, used with `accentText`. */
  accentTint: "#FDE6DE",
} as const;

/** Dark theme: only the two values confirmed in design.md. Everything else is added when dark mode ships. */
export const colorDark = {
  canvas: "#17141F",
  text: "#FBF6EE",
} as const;

/** 4px scale (design.md 2.2). Tailwind's default spacing steps 1, 2, 3, 4, 6, 8, 12 map to these. */
export const space = [4, 8, 12, 16, 24, 32, 48] as const;

/** Radii in px: 10 inputs, 16 cards, 20 sheets (cards are "~16-20px"), 999 chips and pills. */
export const radius = { input: 10, card: 16, sheet: 20, pill: 999 } as const;

/** Minimum touch target in px (design principle 4: thumb-first, >= 44px). */
export const touchTarget = 44;

export const font = {
  /** Outfit (Latin) is loaded by next/font, exposed as --font-outfit. */
  sans: ["var(--font-outfit)", "ui-sans-serif", "system-ui", "sans-serif"],
  /**
   * Noto Naskh Arabic (Urdu; not Nastaliq), exposed as --font-naskh. It has no Latin letters, so brand names,
   * "PKR" and "6:00 PM" fall back per glyph to Outfit and stay consistent with the rest of the UI.
   */
  urdu: [
    "var(--font-naskh)",
    "var(--font-outfit)",
    '"Noto Naskh Arabic"',
    "ui-sans-serif",
    "system-ui",
    "sans-serif",
  ],
} as const;

/** Urdu needs generous leading (design.md 2.2: line-height >= 1.7 for UI). */
export const lineHeight = { latin: 1.5, urdu: 1.75 } as const;

export const tokens = { color, colorDark, space, radius, touchTarget, font, lineHeight } as const;
export type Tokens = typeof tokens;

// ---------------------------------------------------------------------------------------------
// Contrast helpers (WCAG 2.x relative luminance). Used by tests to guard the AA claims above.
// ---------------------------------------------------------------------------------------------

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  const h = hex.replace("#", "");
  const n = Number.parseInt(h, 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}

/** WCAG contrast ratio between two hex colours (1 to 21). */
export function contrast(foreground: string, background: string): number {
  const [a, b] = [luminance(foreground), luminance(background)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (a + 0.05) / (b + 0.05);
}
