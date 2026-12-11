import { color, colorDark, font, radius } from "../tokens.ts";

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/**
 * Renders the Tailwind v4 theme (`theme.css`) from tokens.ts.
 * We reset Tailwind's default colour and radius scales so only brand tokens exist:
 * `bg-red-500` or `rounded-lg` fail to generate, which keeps invented values out of the UI.
 */
export function renderThemeCss(): string {
  const colors = Object.entries(color).map(([k, v]) => `  --color-${kebab(k)}: ${v};`);
  const radii = Object.entries(radius).map(([k, v]) => `  --radius-${k}: ${v}px;`);

  return `/* GENERATED from packages/ui/tokens.ts by scripts/build-theme.ts. Do not edit by hand.
   Regenerate with: pnpm --filter @mahol/ui build:theme */

@theme {
  --color-*: initial;
${colors.join("\n")}

  --radius-*: initial;
${radii.join("\n")}
}

@theme inline {
  --font-sans: ${font.sans.join(", ")};
  --font-urdu: ${font.urdu.join(", ")};
}

/* Dark theme is a switch, not a rewrite: only the values confirmed in design.md exist so far. */
[data-theme="dark"] {
  color-scheme: dark;
  --color-canvas: ${colorDark.canvas};
  --color-ink: ${colorDark.text};
}
`;
}
