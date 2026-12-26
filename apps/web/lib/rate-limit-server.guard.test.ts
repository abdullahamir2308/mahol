import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The service-role key is read in exactly one module (lib/supabase/service-role.ts). This guard keeps
 * it there and out of anything a browser could load: no "use client" file may import it or the other
 * server-only helpers, no other source file may read the key's env var, and only the reviewed server
 * modules below may build a privileged client.
 */
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SKIP = new Set(["node_modules", ".next", "public", "scripts", "tests"]);
const SERVER_ONLY =
  /from\s+["'][^"']*(rate-limit-server|auth-turnstile|auth-otp|service-role|verification-files|account\/delete|auth-profile-gate|auth-profile-enforce)["']/;
const SERVICE_ROLE = "lib/supabase/service-role.ts";

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx|mts)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const files = sources(ROOT).map((path) => ({
  path: relative(ROOT, path).replaceAll("\\", "/"),
  text: readFileSync(path, "utf8"),
}));

describe("service-role key containment", () => {
  it("no client component imports the server-only auth/limiter modules", () => {
    const offenders = files
      .filter(
        (f) => /^\s*["']use client["']/m.test(f.text.slice(0, 200)) && SERVER_ONLY.test(f.text),
      )
      .map((f) => f.path);
    expect(offenders).toEqual([]);
  });

  it("only lib/supabase/service-role.ts reads the service-role key", () => {
    const readers = files
      .filter((f) => /process\.env|env\.\w/.test(f.text))
      .filter((f) => /SUPABASE_(SERVICE_ROLE|SECRET)_KEY/.test(f.text))
      .map((f) => f.path);
    expect(readers).toEqual([SERVICE_ROLE]);
  });

  it("the privileged modules are marked server-only (a client import fails the Next.js build)", () => {
    for (const path of [
      SERVICE_ROLE,
      "lib/rate-limit-server.ts",
      "lib/admin/verification-files.ts",
      "lib/account/delete.ts",
      "lib/auth-profile-gate.ts",
    ]) {
      const file = files.find((f) => f.path === path);
      expect(file?.text, path).toMatch(/^import "server-only";$/m);
    }
  });

  it("only the reviewed server modules build a service-role client", () => {
    const users = files
      .filter((f) => f.path !== SERVICE_ROLE && /from\s+["'][^"']*service-role["']/.test(f.text))
      .map((f) => f.path)
      .sort();
    expect(users).toEqual([
      "lib/account/delete.ts",
      "lib/admin/verification-files.ts",
      // Derives the gate cookie's HMAC key (derivedServerKey); builds no client.
      "lib/auth-profile-gate.ts",
      "lib/rate-limit-server.ts",
    ]);
  });

  it("the limiter is used only by server code (route handlers and server modules)", () => {
    const users = files
      // Type-only imports carry no code (and no key) into a bundle.
      .filter(
        (f) =>
          f.path !== "lib/rate-limit-server.ts" &&
          [
            ...f.text.matchAll(/^import\s+(type\s)?[^;]*?from\s+["'][^"']*rate-limit-server["']/gm),
          ].some((m) => !m[1]),
      )
      .map((f) => f.path);
    expect(users).toEqual(["app/(auth)/auth/email-code/route.ts", "app/(auth)/auth/otp/route.ts"]);
  });
});
