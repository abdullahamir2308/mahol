// CI guard (docs/ops.md §7.2 db job, §10.3): migrations are forward-only, expand/contract.
// Rules:
//   - `drop table` / `drop column` needs a `-- contract: <why>` line in the same file.
//   - no `create index concurrently` (migrations run in a transaction).
// Usage: node lint-migrations.mjs <migrations dir>
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const CONTRACT_MARKER = /^[ \t]*--[ \t]*contract:[ \t]*\S+/m;

/** Remove SQL comments so prose like "-- drop table later" doesn't trigger rules. */
function stripComments(sql) {
  return sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--.*$/gm, "");
}

/** @param {string} sql @returns {string[]} human-readable problems */
export function lintMigration(sql) {
  const code = stripComments(sql);
  const problems = [];
  if (/\bdrop\s+(table|column)\b/i.test(code) && !CONTRACT_MARKER.test(sql)) {
    problems.push("drops a table or column without a `-- contract: <reason>` header");
  }
  if (/\bcreate\s+(unique\s+)?index\s+concurrently\b/i.test(code)) {
    problems.push("uses `create index concurrently` (not allowed inside a migration transaction)");
  }
  return problems;
}

/** @param {string} dir @returns {{ file: string, problems: string[] }[]} */
export function lintMigrationsDir(dir) {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => ({
      file: join(dir, name),
      problems: lintMigration(readFileSync(join(dir, name), "utf8")),
    }))
    .filter(({ problems }) => problems.length > 0);
}

function main() {
  const dir = process.argv[2];
  if (!dir) {
    console.error("usage: lint-migrations.mjs <migrations dir>");
    process.exit(2);
  }
  if (!existsSync(dir)) {
    console.log(`skip: ${dir} does not exist yet`);
    return;
  }
  const failures = lintMigrationsDir(dir);
  if (failures.length === 0) {
    console.log(`ok: migrations in ${dir} pass the expand/contract lint`);
    return;
  }
  for (const { file, problems } of failures) {
    for (const problem of problems) console.error(`${file}: ${problem}`);
  }
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
