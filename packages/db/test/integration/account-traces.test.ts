/**
 * Phase 2.6: after somebody deletes the account, their address is nowhere in the database any more, whichever
 * way they signed in. Through the real Auth server (which writes its own log), as the web server does it:
 * delete_my_account() with their session, then auth.admin.deleteUser. Every table is searched, so a new table
 * that keeps an address fails here.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { Database } from "../../src/database.types";
import { requestEmailCode } from "../../src/email-codes";
import { deleteMyAccount, exportMyData } from "../../src/phase2-rpc";

const { apiUrl, anonKey, dbUrl, serviceRoleKey } = inject("supabase");
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const sql = postgres(dbUrl, { max: 1, onnotice: () => {} });
const service = createClient<Database>(apiUrl, serviceRoleKey, noSession);
const run = randomUUID().slice(0, 8);
let before: postgres.Row;

beforeAll(async () => {
  [before] = (await sql`
    select public_signup, signups_per_hour, signups_per_connection_per_hour, email_signups_per_hour,
           email_sends_per_day from public.app_settings`) as [postgres.Row];
  await sql`update public.app_settings set public_signup = false, signups_per_hour = 1000,
              signups_per_connection_per_hour = 1000, email_signups_per_hour = 900, email_sends_per_day = 1000`;
  // The local stack has no Send Email function with a real sender; say there is one, as the hook would.
  await sql`update private.email_sender set name = 'test' where coalesce(name, 'disabled') = 'disabled'`;
});
afterAll(async () => {
  await sql`delete from auth.users where email like ${`%${run}%`}`;
  await sql`delete from private.signup_email_invites where email like ${`%${run}%`}`;
  await sql`delete from private.phone_blocks where kind <> 'phone'`;
  await sql`update public.app_settings set ${sql(before)}`;
  await sql.end({ timeout: 5 });
});

/** The tables with a row that contains the text. */
async function tablesWith(text: string): Promise<string[]> {
  const tables = await sql<{ name: string }[]>`
    select format('%I.%I', n.nspname, c.relname) as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('auth', 'public', 'private', 'storage') and c.relkind = 'r'
       and has_table_privilege(c.oid, 'select') order by 1`;
  const found: string[] = [];
  for (const { name } of tables) {
    const rows = await sql.unsafe(
      `select 1 from ${name} t where strpos(lower(t::text), $1) > 0 limit 1`,
      [text],
    );
    if (rows.length > 0) found.push(name);
  }
  return found;
}

async function codeFor(email: string) {
  const permit = randomBytes(32).toString("base64url");
  return {
    permit,
    answer: await requestEmailCode(service, {
      email,
      ip: "203.0.113.77",
      locale: "en",
      permitHash: createHash("sha256").update(permit).digest("hex"),
    }),
  };
}

async function join(email: string) {
  const client = createClient<Database>(apiUrl, anonKey, noSession);
  const { permit, answer } = await codeFor(email);
  expect(answer.reason).toBe("ok");
  const { error } = await client.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `http://127.0.0.1:3000/?permit=${permit}` },
  });
  expect(error).toBeNull();
  const [user] = await sql<{ id: string; token: string }[]>`
    select id, confirmation_token as token from auth.users where email = ${email}`;
  const verified = await client.auth.verifyOtp({ token_hash: user!.token, type: "email" });
  expect(verified.error).toBeNull();
  return { id: user!.id, client };
}

const invite = async (email: string) =>
  (await sql<{ r: string }[]>`select private.add_email_invite(${email}) as r`)[0]!.r;

describe("after the account is deleted", () => {
  it("the address is in no table, and the person needs a new invite", async () => {
    const email = `traces.${run}@example.pk`;
    expect(await invite(email)).toBe("added");
    const { id, client } = await join(email);
    await client.auth.refreshSession();
    expect((await exportMyData(client)).invites).toMatchObject([{ kind: "email", value: email }]);
    // The test can see what it looks for.
    expect(await tablesWith(email)).toEqual(
      expect.arrayContaining(["auth.users", "private.signup_email_invites"]),
    );

    await deleteMyAccount(client);
    expect((await service.auth.admin.deleteUser(id)).error).toBeNull();
    expect(await tablesWith(email)).toEqual([]);
    // Auth's log may not even keep the id.
    const log =
      await sql`select 1 from auth.audit_log_entries where strpos(payload::text, ${id}) > 0`;
    expect(log).toHaveLength(0);

    expect((await codeFor(email)).answer.reason).toBe("signup_closed");
    expect(await invite(email)).toBe("added");
    expect((await join(email)).id).not.toBe(id);
  });

  it("a banned person leaves no address either, and stays out", async () => {
    const email = `banned.traces.${run}@example.pk`;
    await invite(email);
    const { id } = await join(email);
    await sql`update public.profiles set status = 'banned' where id = ${id}`;
    expect((await service.auth.admin.deleteUser(id)).error).toBeNull();
    expect(await tablesWith(email)).toEqual([]);
    await invite(email);
    const [row] = await sql`select private.email_blocked(${email}) as blocked`;
    expect(row!.blocked).toBe(true);
    // To this person it looks like any address without an invite.
    expect((await codeFor(email)).answer.reason).toBe("signup_closed");
  });
});
