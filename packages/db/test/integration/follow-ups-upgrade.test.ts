/**
 * Phase 2.6 follow-ups on a database that is in use: the repair of invites that were saved wrongly (20261228110000)
 * and of city names with invisible characters (20261228120000). Runs the files themselves on rows as an older
 * version left them, in a transaction that is always rolled back.
 */
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { afterAll, beforeEach, expect, inject, it } from "vitest";

const { dbUrl } = inject("supabase");
const notices: string[] = [];
const sql = postgres(dbUrl, { max: 1, onnotice: (n) => void notices.push(n.message ?? "") });
const migration = (name: string) =>
  readFileSync(new URL(`../../../../supabase/migrations/${name}.sql`, import.meta.url), "utf8");
class Rollback extends Error {}

async function rolledBack(run: (tx: postgres.TransactionSql) => Promise<void>) {
  await expect(
    sql.begin(async (tx) => {
      await run(tx);
      throw new Rollback();
    }),
  ).rejects.toBeInstanceOf(Rollback);
}

beforeEach(() => void (notices.length = 0));
afterAll(() => sql.end({ timeout: 5 }));

it("repairs saved invites, removes the unclear ones, and tells only how many", async () => {
  await rolledBack(async (tx) => {
    await tx`delete from private.signup_email_invites`;
    const saved = [
      "khan<ali@x.pk",
      "sana<\u200bmailto:sana@x.pk",
      "omar@x.pk<b@y.pk", // two addresses: neither is invited
      "zara<zara@x.pk", // invited correctly as well
      "zara@x.pk",
      "bad<not-an-address",
      "fine@x.pk",
    ];
    for (const email of saved)
      await tx`insert into private.signup_email_invites (email, email_key) values (${email}, ${email})`;
    await tx.unsafe(migration("20261228110000_p26_follow_ups"));
    const rows = await tx`select email, email_key from private.signup_email_invites order by email`;
    expect(rows.map((r) => r.email)).toEqual(["ali@x.pk", "fine@x.pk", "sana@x.pk", "zara@x.pk"]);
    expect(rows.every((r) => r.email === r.email_key)).toBe(true);
    const said = notices.filter((n) => n.includes("invites"));
    expect(said).toEqual(["invites that could not be repaired and were removed: 2"]);
  });
});

it("cleans the names of city requests before the rule applies", async () => {
  await rolledBack(async (tx) => {
    await tx`delete from public.city_requests`;
    await tx`alter table public.city_requests drop constraint city_requests_name_visible`;
    const names = ["Kot\u200bDiji", "Chak 5/12", "a\u200f\u200e", "Hub Chowki"];
    const people = await tx`select id from public.profiles order by id limit ${names.length}`;
    for (const [i, name] of names.entries())
      await tx`insert into public.city_requests (user_id, name) values (${people[i]!.id}, ${name})`;
    await tx.unsafe(migration("20261228120000_p26_city_names"));
    const rows = await tx`select name from public.city_requests order by name`;
    expect(rows.map((r) => r.name)).toEqual(["Chak 5 12", "Hub Chowki", "KotDiji"]);
  });
});
