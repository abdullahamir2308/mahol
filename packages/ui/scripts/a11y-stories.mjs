#!/usr/bin/env node
/**
 * Runs axe-core WITH colour contrast in a real Chromium over every story of the static Ladle build.
 * jsdom (the Vitest axe checks) cannot evaluate contrast, so this closes that gap and doubles as a
 * "every story renders without console errors" check.
 *
 *   pnpm --filter @mahol/ui stories:build && pnpm --filter @mahol/ui a11y:stories
 *
 * Fails (exit 1) on any serious or critical violation or any page/console error.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { launch, LADLE_DIR, MOBILE, openStory, serveLadle } from "./lib/browser.mjs";

const require = createRequire(import.meta.url);
const axePath = require.resolve("axe-core/axe.min.js");
const meta = JSON.parse(readFileSync(join(LADLE_DIR, "meta.json"), "utf8"));
const only = process.argv[2]; // optional substring filter
const ids = Object.keys(meta.stories).filter((id) => !only || id.includes(only));

const server = await serveLadle();
const browser = await launch();
const failures = [];
let contrastChecked = 0;
try {
  const context = await browser.newContext(MOBILE);
  for (const id of ids) {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      // Network 404s for intentionally broken image URLs in the "Error" stories are expected.
      if (
        m.type() === "error" &&
        !/Failed to load resource|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED/.test(m.text())
      ) {
        errors.push(`console.error: ${m.text()}`);
      }
    });
    try {
      await openStory(page, server.url, id);
      await page.addScriptTag({ path: axePath });
      const result = await page.evaluate(async () => {
        return await axe.run(document, {
          // "region": stories are isolated components, not whole pages. Everything else (incl. colour-contrast) is on.
          rules: { region: { enabled: false } },
          resultTypes: ["violations", "incomplete"],
        });
      });
      const blocking = result.violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical",
      );
      const lesser = result.violations.filter(
        (v) => !(v.impact === "serious" || v.impact === "critical"),
      );
      if (!result.violations.some((v) => v.id === "color-contrast")) contrastChecked += 1;
      for (const v of blocking) {
        failures.push(
          `${id}: ${v.impact} ${v.id} - ${v.help}\n${v.nodes
            .slice(0, 3)
            .map((n) => `    ${n.html.slice(0, 140)}`)
            .join("\n")}`,
        );
      }
      for (const v of lesser) console.warn(`warn ${id}: ${v.impact} ${v.id} (${v.nodes.length})`);
      for (const e of errors) failures.push(`${id}: ${e}`);
    } catch (e) {
      failures.push(`${id}: did not render: ${e.message.split("\n")[0]}`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}

console.log(
  `\naxe (with colour contrast) ran on ${ids.length} stories in Chromium; ${contrastChecked} had no contrast violations.`,
);
if (failures.length > 0) {
  console.error(`\n${failures.length} problem(s):\n${failures.join("\n")}`);
  process.exit(1);
}
console.log("No serious or critical violations. All stories rendered without errors.");
