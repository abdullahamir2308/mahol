/**
 * Account deletion through the real Auth admin API (W2.1b). auth.admin.deleteUser makes GoTrue
 * (role supabase_auth_admin) delete from auth.users; the cascade removes the profile and its rows,
 * and the AFTER triggers on those tables fire as supabase_auth_admin. Before 20261221100000 this
 * failed with "permission denied for function is_api_role" (profiles_audit_api_write).
 *
 * W2.8: the full flow the web server action follows: delete_my_account() with the user's own
 * session (soft delete + anonymised messages), then auth.admin.deleteUser with the service role.
 *
 * The local service-role key is a well-known development default; it is used only here, in a
 * Node test, never in client code.
 */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { Database } from "../../src/database.types";
import { deleteMyAccount } from "../../src/phase2-rpc";

const { apiUrl, anonKey, dbUrl, serviceRoleKey } = inject("supabase");
const runId = randomUUID();
const sql = postgres(dbUrl, { max: 1, onnotice: () => {} });
const authAdmin = createClient(apiUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const created: string[] = [];

/** A complete profile, created the way the pgTAP helpers do (GoTrue reads '' token columns). */
async function createUser(name: string, gender: "male" | "female", role = "user"): Promise<string> {
  const id = randomUUID();
  await sql`
    insert into auth.users (instance_id, id, aud, role, raw_user_meta_data, raw_app_meta_data,
                            confirmation_token, recovery_token, email_change_token_new, email_change,
                            email_change_token_current, phone_change, phone_change_token,
                            reauthentication_token, created_at, updated_at)
    values ('00000000-0000-0000-0000-000000000000', ${id}, 'authenticated', 'authenticated',
            ${sql.json({ deletion_test: runId })}, '{}'::jsonb, '', '', '', '', '', '', '', '', now(), now())`;
  await sql`
    update public.profiles
       set first_name = ${name}, last_initial = 'D', gender = ${gender}::public.gender,
           role = ${role}::public.user_role, birth_year = 1995, is_18_confirmed = true,
           city_id = (select id from public.cities where slug = 'lahore')
     where id = ${id}`;
  created.push(id);
  return id;
}

async function createPlan(hostId: string, title: string, audience: string): Promise<string> {
  const [plan] = await sql<{ id: string }[]>`
    insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience, join_mode, status)
    values (${hostId}, (select id from public.categories where slug = 'sports'),
            (select id from public.cities where slug = 'lahore'), ${title}, now() + interval '3 days', 10,
            ${audience}::public.plan_audience, 'open', 'published')
    returning id`;
  if (!plan) throw new Error("plan insert returned nothing");
  await sql`insert into public.plan_private (plan_id, meeting_point_text) values (${plan.id}, 'Main gate')`;
  return plan.id;
}

let host = "";
let peer = "";
let moderator = "";
let otherPlan = "";

beforeAll(async () => {
  host = await createUser("Sadia", "female");
  peer = await createUser("Maryam", "female");
  moderator = await createUser("Usman", "male", "moderator");
  await createPlan(host, `Deletion hosted ${runId}`, "women_only");
  otherPlan = await createPlan(peer, `Deletion other ${runId}`, "family");
  await sql`insert into public.plan_members (plan_id, user_id, role, status)
            values (${otherPlan}, ${host}, 'member', 'approved'), (${otherPlan}, ${moderator}, 'member', 'approved')`;
  await sql`insert into public.messages (plan_id, sender_id, kind, body)
            values (${otherPlan}, ${host}, 'user', 'See you there')`;
  await sql`insert into public.follows (follower_id, followee_id) values (${host}, ${peer}), (${peer}, ${host})`;
  await sql`insert into public.blocks (blocker_id, blocked_id) values (${host}, ${moderator})`;
  await sql`insert into public.reports (reporter_id, target_type, target_id, reason, status, handled_by, handled_at, resolution_action)
            values (${host}, 'user', ${peer}, 'spam', 'dismissed', ${moderator}, now(), 'dismiss')`;
  await sql`insert into public.notifications (user_id, type, payload) values (${host}, 'new_follower', '{}')`;
  await sql`insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
            values (${host}, ${`https://fcm.googleapis.com/fcm/send/deletion-${runId}`}, 'p', 'a')`;
});

afterAll(async () => {
  // Leftovers only if an assertion failed (postgres, not the auth admin, so this always works).
  await sql`delete from auth.users where id = any(${created}::uuid[])`;
  await sql.end({ timeout: 5 });
});

describe("auth.admin.deleteUser", () => {
  it("deletes a host with plans, chat, follows, blocks, reports and push subscriptions", async () => {
    const { error } = await authAdmin.auth.admin.deleteUser(host);
    expect(error).toBeNull();
    const [row] = await sql<
      { profiles: number; plans: number; members: number; follows: number; messages: number }[]
    >`
      select (select count(*)::int from public.profiles where id = ${host}) as profiles,
             (select count(*)::int from public.plans where host_id = ${host}) as plans,
             (select count(*)::int from public.plan_members where user_id = ${host}) as members,
             (select count(*)::int from public.follows where ${host} in (follower_id, followee_id)) as follows,
             (select count(*)::int from public.messages where plan_id = ${otherPlan} and sender_id is null and kind = 'user') as messages`;
    expect(row).toEqual({ profiles: 0, plans: 0, members: 0, follows: 0, messages: 1 });
  });

  it("deletes a moderator who handled reports", async () => {
    const { error } = await authAdmin.auth.admin.deleteUser(moderator);
    expect(error).toBeNull();
    const [row] = await sql<{ profiles: number; reports: number }[]>`
      select (select count(*)::int from public.profiles where id = ${moderator}) as profiles,
             (select count(*)::int from public.reports where target_id = ${peer} and handled_by is null) as reports`;
    expect(row).toEqual({ profiles: 0, reports: 1 });
  });

  it("runs delete_my_account with the user's session, then the auth delete", async () => {
    const leaver = await createUser("Hina", "female");
    await sql`insert into public.plan_members (plan_id, user_id, role, status)
              values (${otherPlan}, ${leaver}, 'member', 'approved')`;
    await sql`insert into public.messages (plan_id, sender_id, kind, body)
              values (${otherPlan}, ${leaver}, 'user', 'My number is 0300')`;
    // A password session for this throwaway user (set by the admin API: no SMS, no signup hook).
    const phone = `92399${String(Date.now()).slice(-7)}`;
    const password = randomUUID();
    const { error: pwError } = await authAdmin.auth.admin.updateUserById(leaver, {
      phone,
      password,
      phone_confirm: true,
    });
    expect(pwError).toBeNull();
    const user = createClient<Database>(apiUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: signInError } = await user.auth.signInWithPassword({ phone, password });
    expect(signInError).toBeNull();

    const result = await deleteMyAccount(user);
    expect(result).toMatchObject({
      alreadyDeleted: false,
      membershipsCancelled: 1,
      messagesAnonymised: 1,
    });
    expect((await deleteMyAccount(user)).alreadyDeleted).toBe(true);
    const [soft] = await sql<{ deleted: boolean; body: string }[]>`
      select (select deleted_at is not null from public.profiles where id = ${leaver}) as deleted,
             (select body from public.messages where sender_id = ${leaver}) as body`;
    expect(soft).toEqual({ deleted: true, body: "[deleted]" });

    const { error } = await authAdmin.auth.admin.deleteUser(leaver);
    expect(error).toBeNull();
    const [row] = await sql<{ profiles: number; anonymised: number; original: number }[]>`
      select (select count(*)::int from public.profiles where id = ${leaver}) as profiles,
             (select count(*)::int from public.messages
               where plan_id = ${otherPlan} and sender_id is null and body = '[deleted]') as anonymised,
             (select count(*)::int from public.messages where body = 'My number is 0300') as original`;
    expect(row).toEqual({ profiles: 0, anonymised: 1, original: 0 });
  });
});
