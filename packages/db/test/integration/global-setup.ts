import { execSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { TestProject } from "vitest/node";

export interface LocalSupabase {
  dbUrl: string;
  apiUrl: string;
  anonKey: string;
  /** Local well-known service-role key: test-only, server-side admin calls (auth.admin.*). */
  serviceRoleKey: string;
}

declare module "vitest" {
  export interface ProvidedContext {
    supabase: LocalSupabase;
  }
}

/**
 * Resolve connection details for the local stack: env vars win (CI can export them), otherwise
 * ask the Supabase CLI. These are the well-known local development defaults, not secrets.
 */
export default function setup(project: TestProject) {
  let dbUrl = process.env.SUPABASE_DB_URL;
  let apiUrl = process.env.SUPABASE_URL;
  let anonKey = process.env.SUPABASE_ANON_KEY;
  let serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!dbUrl || !apiUrl || !anonKey || !serviceRoleKey) {
    const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
    let status: Record<string, string>;
    try {
      const out = execSync(`supabase status -o json --workdir "${resolve(pkgDir, "../..")}"`, {
        cwd: pkgDir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      status = JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>;
    } catch (err) {
      throw new Error(
        "Integration tests need the local Supabase stack. Run `pnpm --filter @mahol/db db:start` first.\n" +
          String(err),
      );
    }
    dbUrl ??= status.DB_URL;
    apiUrl ??= status.API_URL;
    anonKey ??= status.ANON_KEY;
    serviceRoleKey ??= status.SERVICE_ROLE_KEY;
  }

  if (!dbUrl || !apiUrl || !anonKey || !serviceRoleKey)
    throw new Error("Could not resolve local Supabase connection details");
  project.provide("supabase", { dbUrl, apiUrl, anonKey, serviceRoleKey });
}
