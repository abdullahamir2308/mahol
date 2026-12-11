// CI guard (docs/ops.md §7.2): the Supabase service-role key must never reach a client bundle.
// Usage: node check-client-bundle.mjs <dir>   (CI passes apps/web/.next/static)
// Exit 0 when clean, 1 when a finding exists, 2 on usage errors.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const TEXT_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".map", ".json", ".html", ".css", ".txt"]);
const MAX_BYTES = 20 * 1024 * 1024;

/** @type {{ rule: string, pattern: RegExp }[]} */
const PATTERNS = [
  { rule: "env-var-name", pattern: /SUPABASE_SERVICE_ROLE_KEY/ },
  { rule: "service-role-identifier", pattern: /service[_-]?role/i },
  { rule: "secret-key-prefix", pattern: /sb_secret_[A-Za-z0-9_-]{8,}/ },
];
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{8,}/g;

/** @param {string} text @returns {string[]} rule names that matched */
export function scanText(text) {
  const rules = PATTERNS.filter(({ pattern }) => pattern.test(text)).map(({ rule }) => rule);
  for (const match of text.matchAll(JWT)) {
    try {
      const payload = Buffer.from(match[1] ?? "", "base64url").toString("utf8");
      if (/"role"\s*:\s*"service_role"/.test(payload)) rules.push("service-role-jwt");
    } catch {
      // Not a decodable token: ignore.
    }
  }
  return [...new Set(rules)];
}

/** @param {string} dir @returns {string[]} */
function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

/** @param {string} dir @returns {{ file: string, rules: string[] }[]} */
export function scanDir(dir) {
  const findings = [];
  for (const file of listFiles(dir)) {
    const extension = file.slice(file.lastIndexOf("."));
    if (!TEXT_EXTENSIONS.has(extension) || statSync(file).size > MAX_BYTES) continue;
    const rules = scanText(readFileSync(file, "utf8"));
    if (rules.length > 0) findings.push({ file, rules });
  }
  return findings;
}

function main() {
  const dir = process.argv[2];
  if (!dir) {
    console.error("usage: check-client-bundle.mjs <dir>");
    process.exit(2);
  }
  if (!existsSync(dir)) {
    console.error(`client bundle dir not found: ${dir} (run the build first)`);
    process.exit(2);
  }
  const findings = scanDir(dir);
  if (findings.length === 0) {
    console.log(`ok: no service-role references in ${dir}`);
    return;
  }
  for (const { file, rules } of findings) console.error(`FOUND ${rules.join(", ")} in ${file}`);
  console.error(
    "The service-role key must never be bundled for the browser (CLAUDE.md non-negotiable).",
  );
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
