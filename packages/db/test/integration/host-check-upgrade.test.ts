/**
 * Phase 2.6 R2: "hosts need a checked ID" (20261226160400) on a database that holds the demo data (staging,
 * seeded long ago) and on one that doesn't (production, whatever else is in it). Puts the schema back to just
 * before that file and runs the file itself, in a transaction that is always rolled back.
 */
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { afterAll, describe, expect, inject, it } from "vitest";

const { dbUrl } = inject("supabase");
const sql = postgres(dbUrl, { max: 1, onnotice: () => {} });
const migration = readFileSync(
  new URL("../../../../supabase/migrations/20261226160400_p26_host_check.sql", import.meta.url),
  "utf8",
);
const SEED_USER = "00000000-0000-4000-8000-000000000001";
class Rollback extends Error {}

async function upgrade(prepare: (tx: postgres.TransactionSql) => Promise<unknown>) {
  let on: boolean | undefined;
  const run = sql.begin(async (tx) => {
    await tx.unsafe(`
      drop trigger plans_host_check on public.plans;
      drop function private.plans_host_check(), public.get_my_hosting_status();
      alter table public.app_settings drop column hosts_need_checked_id;`);
    await prepare(tx);
    await tx.unsafe(migration);
    const [row] = await tx`select hosts_need_checked_id as on from public.app_settings`;
    on = row?.on;
    throw new Rollback();
  });
  await expect(run).rejects.toBeInstanceOf(Rollback);
  return on;
}

afterAll(() => sql.end({ timeout: 5 }));

describe("host check migration on an existing project", () => {
  it("with the demo data (staging): off, without a manual step", async () => {
    expect(await upgrade(async () => {})).toBe(false);
  });

  it("without the demo data: on, also when sign-up is open and people are there", async () => {
    const on = await upgrade(
      (tx) => tx`update auth.users set raw_user_meta_data = '{}' where id = ${SEED_USER}`,
    );
    expect(on).toBe(true);
  });
});
