import { configureAxe } from "vitest-axe";

/**
 * jsdom has no layout engine, so axe cannot evaluate colour contrast here. Contrast is covered by
 * (1) the token tests (tokens.test.ts, WCAG ratios for every text/background pair we use) and
 * (2) scripts/a11y-stories.mjs, which runs axe with contrast enabled in a real browser over every story.
 * "region" is off because components are tested in isolation, outside page landmarks.
 */
const axe = configureAxe({
  rules: {
    "color-contrast": { enabled: false },
    region: { enabled: false },
  },
});

/** Fails on any serious or critical axe violation and prints which rules failed and on which nodes. */
export async function expectNoA11yViolations(container: Element): Promise<void> {
  const results = await axe(container);
  const blocking = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );
  const lesser = results.violations.filter(
    (v) => v.impact !== "serious" && v.impact !== "critical",
  );
  if (lesser.length > 0) {
    console.warn(
      `axe (moderate/minor) ${lesser.map((v) => `${v.id}: ${v.nodes.length} node(s)`).join("; ")}`,
    );
  }
  if (blocking.length > 0) {
    const message = blocking
      .map((v) => `${v.impact} ${v.id}: ${v.help}\n${v.nodes.map((n) => `  ${n.html}`).join("\n")}`)
      .join("\n\n");
    throw new Error(`axe found ${blocking.length} serious/critical violation(s):\n${message}`);
  }
}
