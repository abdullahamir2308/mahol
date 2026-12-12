// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** Design principle 5 / CLAUDE.md: logical CSS only (start/end, ms/me, ps/pe). Never left/right. */
const FORBIDDEN: [string, RegExp][] = [
  ["ml-/mr-/pl-/pr- utilities", /(?<![\w-])-?(?:ml|mr|pl|pr)-(?:\d|\[|px|auto)/],
  ["left-/right- inset utilities", /(?<![\w-])-?(?:left|right)-(?:\d|\[|px|full|1\/|auto)/],
  ["text-left / text-right", /(?<![\w-])text-(?:left|right)(?![\w-])/],
  ["float / clear left or right", /(?<![\w-])(?:float|clear)-(?:left|right)/],
  ["rounded-l/r/tl/tr/bl/br", /(?<![\w-])rounded-(?:l|r|tl|tr|bl|br)(?:-|(?![\w-]))/],
  ["border-l / border-r", /(?<![\w-])border-(?:l|r)(?:-|(?![\w-]))/],
  ["translate-x (physical)", /(?<![\w-])-?translate-x-/],
  ["scroll-m/p l/r", /(?<![\w-])scroll-(?:ml|mr|pl|pr)-/],
  [
    "CSS physical properties",
    /(?:^|[\s{;])(?:margin|padding|border)-(?:left|right)\s*:|(?:^|[\s{;])(?:left|right)\s*:/m,
  ],
];

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name === ".ladle-build" || name === "build")
      continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (
      /\.(tsx?|css|mjs)$/.test(name) &&
      !name.endsWith(".test.ts") &&
      !name.endsWith(".test.tsx")
    )
      out.push(full);
  }
  return out;
}

const here = fileURLToPath(new URL("../", import.meta.url));
const roots = [
  join(here, "src"),
  join(here, "base.css"),
  join(here, "..", "..", "apps", "web", "app"),
];
const files = roots.flatMap((r) => (r.endsWith(".css") ? [r] : walk(r)));

describe("logical CSS only", () => {
  it("scans the UI package and the app routes", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it.each(FORBIDDEN)("no %s", (_name, pattern) => {
    const offenders = files.filter((f) => pattern.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
