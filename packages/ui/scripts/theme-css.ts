import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";
import {
  breakpoint,
  color,
  colorDark,
  font,
  lineHeight,
  radius,
  shadow,
  typeScale,
} from "../tokens.ts";

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/**
 * Renders the Tailwind v4 theme (`theme.css`) from tokens.ts.
 * We reset Tailwind's default colour and radius scales so only brand tokens exist:
 * `bg-red-500` or `rounded-lg` fail to generate, which keeps invented values out of the UI.
 * The output is formatted with the repo's Prettier config so `prettier --check` (CI) never rewrites it.
 */
export async function renderThemeCss(): Promise<string> {
  const colors = Object.entries(color).flatMap(([k, v]) =>
    typeof v === "string"
      ? [`  --color-${kebab(k)}: ${v};`]
      : Object.entries(v).map(([sub, hex]) => `  --color-${kebab(k)}-${kebab(sub)}: ${hex};`),
  );
  const radii = Object.entries(radius).map(([k, v]) => `  --radius-${k}: ${v}px;`);
  const shadows = Object.entries(shadow).map(([k, v]) => `  --shadow-${k}: ${v};`);
  // Type scale as utilities (text-display, text-title, ...): size, line height and weight together, with the
  // desktop step built in and the Urdu line height (>= 1.7) applied automatically.
  const type = Object.entries(typeScale).map(([name, t]) => {
    const desktop =
      "desktop" in t
        ? `\n  @media (width >= ${breakpoint.desktop}px) {\n    font-size: ${t.desktop.size}px;\n    line-height: ${t.desktop.line}px;\n  }`
        : "";
    return `@utility text-${name} {\n  font-size: ${t.size}px;\n  line-height: ${t.line}px;\n  font-weight: ${t.weight};${desktop}\n  &:lang(ur) {\n    line-height: ${lineHeight.urdu};\n  }\n}`;
  });

  const raw = `/* GENERATED from packages/ui/tokens.ts by scripts/build-theme.ts. Do not edit by hand.
   Regenerate with: pnpm --filter @mahol/ui build:theme */

@theme {
  --color-*: initial;
${colors.join("\n")}

  --radius-*: initial;
${radii.join("\n")}

  --shadow-*: initial;
${shadows.join("\n")}
}

${type.join("\n\n")}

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
