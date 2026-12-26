import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Lighthouse saves the headers it was given (the Vercel bypass secret, the session cookie) in every report, and
 * the reports of this public repository can be downloaded by anyone. Empties them in the JSON and in the copy
 * inside the HTML, and removes every given value wherever else it stands.
 */
export function scrubReport(text, secrets = []) {
  const emptied = text.replace(
    /"extraHeaders"(\s*):(\s*)\{(?:[^{}"]|"(?:[^"\\]|\\.)*")*\}/g,
    '"extraHeaders"$1:$2{}',
  );
  return secrets
    .filter(Boolean)
    .reduce((out, secret) => out.split(secret).join("[redacted]"), emptied);
}

export function scrubReports(dir, secrets) {
  for (const name of readdirSync(dir).filter((file) => /\.(json|html)$/.test(file))) {
    const path = join(dir, name);
    writeFileSync(path, scrubReport(readFileSync(path, "utf8"), secrets));
  }
}
