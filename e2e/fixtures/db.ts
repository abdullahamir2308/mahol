/**
 * Direct SQL against the LOCAL database, for what no API can do on purpose: reading the private
 * tables (ban list, kept copies), shifting their times and running their cleanup jobs. Test setup and
 * assertions only. `postgres` is already a dev dependency of packages/db, resolved from there.
 */
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertLocal } from "./supabase";

type Row = Record<string, unknown>;
type Sql = {
  unsafe: (query: string, params?: unknown[]) => Promise<Row[]>;
  end: () => Promise<void>;
};

const dbPackage = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../packages/db/package.json",
);

/** Runs one statement on a short-lived connection (`$1`, `$2` ... for values). */
export async function sql<T extends Row = Row>(
  query: string,
  params: unknown[] = [],
): Promise<T[]> {
  const url =
    process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
  assertLocal(url);
  // The client lets `?host=` in the URL override the host that was just checked.
  if (new URL(url).search) throw new Error("SUPABASE_DB_URL must not have query parameters");
  type Connect = (url: string, options: Record<string, unknown>) => Sql;
  const loaded = createRequire(dbPackage)("postgres") as Connect | { default: Connect };
  const postgres = typeof loaded === "function" ? loaded : loaded.default;
  const client = postgres(url, { max: 1, onnotice: () => {} });
  try {
    return (await client.unsafe(query, params)) as T[];
  } finally {
    await client.end();
  }
}
