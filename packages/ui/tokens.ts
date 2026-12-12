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
  /**
   * Category tints (design.md 2.7.4): soft backgrounds that sit on cream, never the accent. Ink text passes AA on
   * every one. They back the brand fallback cover and the icon circles of category chips.
   */
  cat: {
    sports: "#E3ECDF",
    travel: "#DCE8EC",
    tech: "#E6E3F0",
    gaming: "#ECE0E6",
    bikes: "#EDE5D6",
    womens: "#F2E4D8",
  },
} as const;

export type CategoryTintKey = keyof typeof color.cat;

/** Category slug (the `categories.slug` column) to its tint key. Unknown slugs get the sand fallback. */
export const CATEGORY_TINT_BY_SLUG: Readonly<Record<string, CategoryTintKey>> = {
  sports: "sports",
  "travel-trips": "travel",
  "tech-startups": "tech",
  "gaming-esports": "gaming",
  "bikes-cars": "bikes",
  "womens-circles": "womens",
};

/** Dark theme: only the two values confirmed in design.md. Everything else is added when dark mode ships. */
export const colorDark = {
  canvas: "#17141F",
  text: "#FBF6EE",
} as const;

/** 4px scale (design.md 2.2). Tailwind's default spacing steps 1, 2, 3, 4, 6, 8, 12 map to these. */
export const space = [4, 8, 12, 16, 24, 32, 48] as const;

/**
 * Radii in px (design.md 2.7.2): inputs 12, compact thumbnails 14, tiles 16, photos/cards/sheets 20,
 * the mobile plan hero 24, chips and pills 999.
 */
export const radius = {
  input: 12,
  thumb: 14,
  tile: 16,
  card: 20,
  sheet: 20,
  hero: 24,
  pill: 999,
} as const;

/** The one shadow (design.md 2.7.2): floating elements only (sticky action bar, sheets, the "+" button). */
export const shadow = { float: "0 8px 24px rgb(23 20 31 / 0.10)" } as const;

/**
 * Type scale (design.md 2.7.3). Sizes and line heights in px, mobile first; `desktop` applies from 1024px.
 * Urdu (Noto Naskh Arabic) always gets a line height of at least 1.7 (see `lineHeight.urdu`).
 */
export const typeScale = {
  display: { size: 32, line: 38, weight: 700, desktop: { size: 44, line: 52 } },
  title: { size: 26, line: 32, weight: 700, desktop: { size: 32, line: 40 } },
  heading: { size: 20, line: 26, weight: 600, desktop: { size: 22, line: 28 } },
  "card-title": { size: 17, line: 22, weight: 600, desktop: { size: 18, line: 24 } },
  body: { size: 16, line: 24, weight: 400 },
  meta: { size: 14, line: 20, weight: 500 },
  caption: { size: 13, line: 18, weight: 500 },
} as const satisfies Record<
  string,
  { size: number; line: number; weight: number; desktop?: { size: number; line: number } }
>;

/** Layout breakpoints in px (design.md 2.7.2): 2-column grid from `tablet`, top-bar shell from `desktop`. */
export const breakpoint = { tablet: 640, desktop: 1024 } as const;

/** Motion (design.md 2.7.7): 150-200ms ease-out; card press scales to 0.98. */
export const motion = {
  fast: 150,
  base: 200,
  press: 0.98,
  easing: "cubic-bezier(0.2, 0, 0, 1)",
} as const;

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

export const tokens = {
  color,
  colorDark,
  space,
  radius,
  shadow,
  typeScale,
  breakpoint,
  motion,
  touchTarget,
  font,
  lineHeight,
} as const;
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
