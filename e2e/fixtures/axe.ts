/**
 * axe-core in a real browser, for specs that must show a screen has no serious accessibility problems
 * (colour contrast included, which jsdom cannot check). axe-core is already a dev dependency of
 * packages/ui; it is resolved from there, so e2e adds no dependency.
 */
import { expect, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const uiPackage = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../packages/ui/package.json",
);
const axePath = createRequire(uiPackage).resolve("axe-core/axe.min.js");

interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  nodes: { html: string }[];
}

/** Fails on any serious or critical violation on the page as it is now (mobile viewport, current language). */
export async function expectNoSeriousA11yViolations(page: Page, label: string): Promise<void> {
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    const axe = (
      window as unknown as { axe: { run: (c: Document) => Promise<{ violations: unknown[] }> } }
    ).axe;
    return (await axe.run(document)).violations as AxeViolation[];
  });
  const blocking = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(
    blocking.map((v) => `${v.impact} ${v.id}: ${v.help} -> ${v.nodes[0]?.html.slice(0, 120)}`),
    `axe: ${label}`,
  ).toEqual([]);
}
