// Migration lint (docs/ops.md §10.3): destructive statements need a `-- contract:` header.
// Used by `pnpm --filter @mahol/db lint` until the shared ESLint config (W1.1) lands; CI can call
// it directly as well. Exits non-zero on violations.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DESTRUCTIVE = [
  { name: "drop table", re: /\bdrop\s+table\b/i },
  { name: "drop column", re: /\bdrop\s+column\b/i },
  { name: "drop type", re: /\bdrop\s+type\b/i },
  { name: "drop schema", re: /\bdrop\s+schema\b/i },
  { name: "drop view", re: /\bdrop\s+(materialized\s+)?view\b/i },
  { name: "rename", re: /\balter\s+table\b[^;]*\brename\b/i },
  { name: "truncate", re: /\btruncate\b/i },
];

const CONTRACT_HEADER = /^\s*--\s*contract:\s*\S/im;
const FILE_NAME = /^\d{14}_[a-z0-9_]+\.sql$/;

/** Remove comments and quoted literals so only executable SQL is inspected. */
export function stripSql(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/gi, " ")
    .replace(/'(?:[^']|'')*'/g, "''");
}

/** Problems in one migration file (empty array = ok). */
export function checkMigration(fileName, sql) {
  const problems = [];
  if (!FILE_NAME.test(fileName)) {
    problems.push(`${fileName}: name must be <14-digit timestamp>_<snake_case>.sql`);
  }
  const body = stripSql(sql);
  const hasHeader = CONTRACT_HEADER.test(sql.split("\n").slice(0, 10).join("\n"));
  for (const rule of DESTRUCTIVE) {
    if (rule.re.test(body) && !hasHeader) {
      problems.push(
        `${fileName}: "${rule.name}" requires a "-- contract: <reason>" header in the first 10 lines (docs/ops.md §10.3)`,
      );
    }
  }
  return problems;
}

export function checkMigrationsDir(dir) {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .flatMap((f) => checkMigration(f, readFileSync(join(dir, f), "utf8")));
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations");
  const problems = checkMigrationsDir(dir);
  if (problems.length > 0) {
    for (const p of problems) console.error(p);
    process.exit(1);
  }
  console.log("migrations: ok (forward-only; no unmarked destructive statements)");
}
