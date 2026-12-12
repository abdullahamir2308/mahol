import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const read = (path: string) => readFileSync(resolve(here, path), "utf8");

/**
 * Next 16.5 writes files into the tree while you work: a managed block in apps/web/AGENTS.md (`next dev`)
 * and next-env.d.ts (`next dev`, `next build`, `next typegen`). They must never show up as diffs.
 */
describe("files Next generates", () => {
  it("does not let `next dev` write agent instructions", () => {
    const config = read("next.config.ts");
    expect(config).toMatch(/\bagentRules:\s*false\b/);
    expect(config).toMatch(/\bagentUpgrade:\s*false\b/);
  });

  it("ignores AGENTS.md and next-env.d.ts, and typecheck generates the latter first", () => {
    const ignore = read("../../.gitignore").split(/\r?\n/);
    expect(ignore).toContain("apps/web/AGENTS.md");
    expect(ignore).toContain("next-env.d.ts");
    expect(JSON.parse(read("package.json")).scripts.typecheck).toMatch(/^next typegen && tsc/);
  });

  it("does not track next-env.d.ts", () => {
    let tracked = "";
    try {
      tracked = execFileSync("git", ["ls-files", "--", "next-env.d.ts"], {
        cwd: here,
        encoding: "utf8",
      });
    } catch {
      return; // not a git checkout (a source tarball): nothing to check
    }
    expect(tracked.trim()).toBe("");
  });
});
