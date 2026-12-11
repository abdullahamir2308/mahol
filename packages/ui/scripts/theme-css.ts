import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";
import { color, colorDark, font, radius } from "../tokens.ts";

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/**
 * Renders the Tailwind v4 theme (`theme.css`) from tokens.ts.
 * We reset Tailwind's default colour and radius scales so only brand tokens exist:
 * `bg-red-500` or `rounded-lg` fail to generate, which keeps invented values out of the UI.
 * The output is formatted with the repo's Prettier config so `prettier --check` (CI) never rewrites it.
 */
export async function renderThemeCss(): Promise<string> {
  const colors = Object.entries(color).map(([k, v]) => `  --color-${kebab(k)}: ${v};`);
  const radii = Object.entries(radius).map(([k, v]) => `  --radius-${k}: ${v}px;`);

  const raw = `/* GENERATED from packages/ui/tokens.ts by scripts/build-theme.ts. Do not edit by hand.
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
  const target = fileURLToPath(new URL("../theme.css", import.meta.url));
  return format(raw, { ...(await resolveConfig(target)), parser: "css" });
}
