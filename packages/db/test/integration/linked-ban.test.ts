/**
 * Phase 2.5 G1: banning a person whose account is gone also bans the account they re-joined with
 * (app_settings.ban_linked_accounts), end to end through the real Auth server, and an admin undoes it.
 * Uses the reserved test number …0092 (config.jsonc test_otp): no SMS is ever sent.
 */
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { Database } from "../../src/database.types";

const { apiUrl, anonKey, dbUrl, serviceRoleKey } = inject("supabase");
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const sql = postgres(dbUrl, { max: 1, onnotice: () => {} });
const service = createClient<Database>(apiUrl, serviceRoleKey, noSession);
const PERSON = "923000000092";
const ADMIN = "923000000003";
const reports: string[] = [];

async function reset() {
  await sql`delete from auth.users where phone = ${PERSON}`;
  await sql`delete from private.phone_blocks where phone_hash = private.phone_hash(${PERSON})`;
}

async function signIn(phone: string) {
  const client = createClient<Database>(apiUrl, anonKey, noSession);
  let sent = await client.auth.signInWithOtp({ phone });
  // Auth sends one code per number every 5 seconds, and another test file may just have used this one.
  for (let i = 0; i < 6 && sent.error?.code === "over_sms_send_rate_limit"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    sent = await client.auth.signInWithOtp({ phone });
  }
  expect(sent.error).toBeNull();
  const { data, error } = await client.auth.verifyOtp({ phone, token: "123456", type: "sms" });
  expect(error).toBeNull();
  return { client, id: data.user?.id as string };
}

async function state(id: string) {
  const [row] = await sql<{ status: string; blocked: boolean }[]>`
    select p.status::text as status,
           exists (select 1 from private.phone_blocks b where b.phone_hash = private.phone_hash(${PERSON})) as blocked
      from public.profiles p where p.id = ${id}`;
  return row;
}

beforeAll(reset);
afterAll(async () => {
  await reset();
  await sql`delete from private.moderation_evidence e using public.reports r
             where r.id = any(${reports}::uuid[]) and e.target_id = r.target_id`;
  await sql`delete from public.reports where id = any(${reports}::uuid[])`;
  await sql.end({ timeout: 5 });
});

describe("linked ban through Supabase Auth", () => {
  it("report, delete, re-join, ban: the new account is banned, and an admin can undo it", async () => {
    const first = await signIn(PERSON);
    const [report] = await sql<{ id: string }[]>`
      insert into public.reports (target_type, target_id, reason) values ('user', ${first.id}, 'harassment')
      returning id`;
    const reportId = report?.id as string;
    reports.push(reportId);
    expect((await first.client.rpc("delete_my_account")).error).toBeNull();
    expect((await service.auth.admin.deleteUser(first.id)).error).toBeNull();

    const second = await signIn(PERSON);
    expect(second.id).not.toBe(first.id);
    const [city] = await sql<{ id: string }[]>`select id from public.cities where is_live limit 1`;
    const interests = await sql<{ id: string }[]>`
      select i.id from public.interests i join public.categories c on c.id = i.category_id
       where c.is_live limit 3`;
    const onboard = () =>
      second.client.rpc("complete_onboarding", {
        p_first_name: "Again",
        p_last_initial: "A",
        p_gender: "male",
        p_is_adult: true,
        p_city_id: city?.id as string,
        p_interest_ids: interests.map((i) => i.id),
        p_locale: "en",
      });

    const admin = await signIn(ADMIN);
    const banned = await admin.client.rpc("moderate_report", {
      p_report_id: reportId,
      p_action: "ban",
    });
    expect(banned.error).toBeNull();
    expect(await state(second.id)).toEqual({ status: "banned", blocked: true });
    expect((await onboard()).error?.message).toBe("account_inactive");
    expect(
      await sql`select actor_id, metadata ->> 'report_id' as report_id, metadata ->> 'offender_id' as offender_id
                  from public.audit_log where action = 'user.linked_ban' and target_id = ${second.id}`,
    ).toEqual([{ actor_id: admin.id, report_id: reportId, offender_id: first.id }]);

    const undo = await admin.client.rpc("set_user_status", {
      p_user_id: second.id,
      p_status: "active",
      p_reason: "number reassigned",
    });
    expect(undo.error).toBeNull();
    expect(await state(second.id)).toEqual({ status: "active", blocked: false });
    expect((await onboard()).error).toBeNull();
    // Nothing is left behind that would stop the number: delete, and join once more.
    expect((await service.auth.admin.deleteUser(second.id)).error).toBeNull();
    expect((await signIn(PERSON)).id).not.toBe(second.id);
  });
});
