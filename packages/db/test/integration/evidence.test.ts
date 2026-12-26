/**
 * Phase 2.5 G1: evidence kept through the real auth.admin.deleteUser (GoTrue deletes as
 * supabase_auth_admin and the cascade fires our triggers), for a sender and for a host, and a report
 * filed at the same moment as the deletion (two real connections). G5: the version that was reported,
 * under concurrent edits, and its cover files through the real Storage API.
 */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

const { apiUrl, anonKey, dbUrl, serviceRoleKey } = inject("supabase");
const sql = postgres(dbUrl, { max: 8, onnotice: () => {} });
const service = createClient(apiUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const created: string[] = [];
const targets: string[] = [];
let reporter = "";
const PHONE = "923000000091"; // reserved test number (config.jsonc test_otp)

async function createUser(name: string): Promise<string> {
  const id = randomUUID();
  // GoTrue reads the token columns as '' (not null).
  await sql`
    insert into auth.users (instance_id, id, aud, role, raw_user_meta_data, raw_app_meta_data,
                            confirmation_token, recovery_token, email_change_token_new, email_change,
                            email_change_token_current, phone_change, phone_change_token,
                            reauthentication_token, created_at, updated_at)
    values ('00000000-0000-0000-0000-000000000000', ${id}, 'authenticated', 'authenticated',
            '{}'::jsonb, '{}'::jsonb, '', '', '', '', '', '', '', '', now(), now())`;
  await sql`
    update public.profiles set first_name = ${name}, last_initial = 'E', gender = 'male', is_18_confirmed = true
     where id = ${id}`;
  created.push(id);
  return id;
}

async function createPlan(hostId: string): Promise<string> {
  const [plan] = await sql<{ id: string }[]>`
    insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience, join_mode, status)
    values (${hostId}, (select id from public.categories where slug = 'sports'),
            (select id from public.cities where slug = 'lahore'), 'Evidence plan', now() + interval '3 days', 10,
            'family', 'open', 'published')
    returning id`;
  if (!plan) throw new Error("plan insert returned nothing");
  targets.push(plan.id);
  return plan.id;
}

async function createMessage(planId: string, senderId: string, body: string): Promise<string> {
  const id = randomUUID();
  await sql`insert into public.messages (id, plan_id, sender_id, body) values (${id}, ${planId}, ${senderId}, ${body})`;
  targets.push(id);
  return id;
}

const report = (db: postgres.Sql | postgres.TransactionSql, type: string, id: string) =>
  db`insert into public.reports (reporter_id, target_type, target_id, reason)
     values (${reporter}, ${type}::public.report_target, ${id}, 'harassment')`;

async function evidence(id: string) {
  const [row] = await sql<
    {
      message_body: string | null;
      plan_title: string | null;
      first_name: string | null;
      has_hash: boolean;
    }[]
  >`select message_body, plan_title, first_name, offender_phone_hash is not null as has_hash
      from private.moderation_evidence where target_id = ${id}`;
  return row;
}

/** Until another connection waits for a row lock (the deletion has reached a reported row). */
async function waitUntilBlocked() {
  for (let i = 0; i < 100; i++) {
    const [row] = await sql<{ n: number }[]>`
      select count(*)::int as n from pg_stat_activity
       where wait_event_type = 'Lock' and usename = 'supabase_auth_admin'`;
    if (row && row.n > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("the deletion never waited for the report");
}

beforeAll(async () => {
  reporter = await createUser("Reporter");
});

afterAll(async () => {
  await sql`delete from public.reports where target_id = any(${targets}::uuid[])`;
  await sql`delete from auth.users where id = any(${created}::uuid[])`;
  await sql`delete from private.moderation_evidence where target_id = any(${targets}::uuid[])`;
  await sql.end({ timeout: 5 });
});

describe("evidence through auth.admin.deleteUser", () => {
  it("keeps a reported message when the sender's auth user is deleted", async () => {
    const sender = await createUser("Sender");
    const plan = await createPlan(await createUser("Host"));
    const message = await createMessage(plan, sender, "kept: sender");
    await report(sql, "message", message);
    expect((await service.auth.admin.deleteUser(sender)).error).toBeNull();
    expect(await evidence(message)).toMatchObject({
      message_body: "kept: sender",
      first_name: "Sender",
    });
  });

  it("keeps the plan and another member's message when the host's auth user is deleted", async () => {
    const host = await createUser("Host");
    const sender = await createUser("Member");
    const plan = await createPlan(host);
    const message = await createMessage(plan, sender, "kept: host cascade");
    await report(sql, "message", message);
    await report(sql, "plan", plan);
    expect((await service.auth.admin.deleteUser(host)).error).toBeNull();
    expect(await sql`select 1 from public.messages where id = ${message}`).toHaveLength(0);
    expect(await evidence(message)).toMatchObject({
      message_body: "kept: host cascade",
      first_name: "Member",
    });
    expect(await evidence(plan)).toMatchObject({ plan_title: "Evidence plan", first_name: "Host" });
  });

  it("a report being filed while the message is anonymised is not missed", async () => {
    const sender = await createUser("Racer");
    const message = await createMessage(await createPlan(reporter), sender, "kept: race");
    let anonymised: Promise<unknown> | undefined;
    await sql.begin(async (tx) => {
      await report(tx, "message", message); // not committed yet, holds the share lock
      anonymised =
        sql`update public.messages set body = '[deleted]', metadata = '{"anonymised": true}'::jsonb
                        where id = ${message}`.execute();
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await anonymised;
    expect(await sql`select body from public.messages where id = ${message}`).toEqual([
      { body: "[deleted]" },
    ]);
    expect(await evidence(message)).toMatchObject({ message_body: "kept: race" });
  });

  it("reports being filed while the host's auth user is deleted are not missed", async () => {
    const host = await createUser("Host");
    await sql`delete from auth.users where phone = ${PHONE}`;
    await sql`update auth.users set phone = ${PHONE} where id = ${host}`;
    const sender = await createUser("Member");
    const plan = await createPlan(host);
    const members = await createMessage(plan, sender, "kept: member, host race");
    const hosts = await createMessage(plan, host, "kept: host, host race");
    let deletion: ReturnType<typeof service.auth.admin.deleteUser> | undefined;
    await sql.begin(async (tx) => {
      await report(tx, "message", members); // not committed yet, holds the share locks
      await report(tx, "message", hosts);
      await report(tx, "plan", plan);
      deletion = service.auth.admin.deleteUser(host);
      await waitUntilBlocked();
    });
    expect((await deletion)?.error).toBeNull();
    expect(await sql`select 1 from public.plans where id = ${plan}`).toHaveLength(0);
    expect(await evidence(members)).toMatchObject({
      message_body: "kept: member, host race",
      first_name: "Member",
    });
    // The host's own rows go after their auth user: the name and the hash a ban needs must still be there.
    expect(await evidence(hosts)).toMatchObject({
      message_body: "kept: host, host race",
      first_name: "Host",
      has_hash: true,
    });
    expect(await evidence(plan)).toMatchObject({
      plan_title: "Evidence plan",
      first_name: "Host",
      has_hash: true,
    });
  });
});

describe("the reported version of a plan", () => {
  const snapshots = (planId: string) =>
    sql<{ plan_title: string; plan_cover_path: string | null }[]>`
      select plan_title, plan_cover_path from private.report_snapshots where target_id = ${planId}`;

  it("an edit doesn't wait for a report being filed, and can't change what the report keeps", async () => {
    const plan = await createPlan(await createUser("Host"));
    await sql.begin(async (tx) => {
      await report(tx, "plan", plan); // not committed yet
      await sql`update public.plans set title = 'Rewritten' where id = ${plan}`; // would hang here
    });
    expect(await snapshots(plan)).toMatchObject([{ plan_title: "Evidence plan" }]);
  });

  it("reports, edits, decisions, purges and the host's deletion at once: no deadlock, nothing lost", async () => {
    for (let round = 0; round < 6; round++) {
      const host = await createUser("Host");
      const people = await Promise.all(["A", "B", "C", "D"].map((n) => createUser(`Person ${n}`)));
      const plan = await createPlan(host);
      // One report per transaction, as report_content does. Both in one would lock the plan before the host's
      // profile, the opposite of the deletion's order, and Postgres would sometimes abort one of them.
      const one = (by: string, type: string, id: string) => sql`
        insert into public.reports (reporter_id, target_type, target_id, reason)
        values (${by}, ${type}::public.report_target, ${id}, 'spam')`;
      const file = (by: string) => Promise.all([one(by, "plan", plan), one(by, "user", host)]);
      await file(people[0]!);
      const results = await Promise.allSettled([
        ...people.slice(1).map(file),
        sql`update public.plans set title = 'Rewritten' where id = ${plan}`.execute(),
        sql`update public.profiles set bio = 'Rewritten' where id = ${host}`.execute(),
        sql`update public.reports set status = 'actioned', handled_at = now(), resolution_action = 'warn'
             where target_id = ${host} and reporter_id = ${people[0]!}`.execute(),
        sql`select private.purge_report_snapshots()`.execute(),
        service.auth.admin.deleteUser(host).then(({ error }) => {
          if (error) throw error;
        }),
      ]);
      expect(results.filter((r) => r.status === "rejected")).toEqual([]);
      // The first report was there before all of it: its copy says what it was about.
      const [first] = await sql`
        select s.plan_title, s.first_name from private.report_snapshots s
          join public.reports r on r.id = s.report_id
         where r.target_id = ${plan} and r.reporter_id = ${people[0]!}`;
      expect(first).toEqual({ plan_title: "Evidence plan", first_name: "Host" });
      expect(await evidence(plan)).toBeDefined();
      targets.push(host);
    }
  }, 60_000);

  it("the host can't delete or overwrite the reported photo through the Storage API", async () => {
    const host = createClient(apiUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const phone = "923000000001"; // seeded demo user (config.jsonc test_otp)
    let sent = await host.auth.signInWithOtp({ phone });
    for (let i = 0; i < 6 && sent.error?.code === "over_sms_send_rate_limit"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      sent = await host.auth.signInWithOtp({ phone });
    }
    const { data: session } = await host.auth.verifyOtp({ phone, token: "123456", type: "sms" });
    const plan = await createPlan(session.user!.id);
    const covers = host.storage.from("plan-covers");
    const [kept, other] = [`${plan}/keptcover01-800.webp`, `${plan}/othercover1-800.webp`];
    const options = { contentType: "image/webp" };
    try {
      for (const name of [kept, other])
        expect((await covers.upload(name, Buffer.from("original"), options)).error).toBeNull();
      await sql`update public.plans set cover_path = ${`${plan}/keptcover01`} where id = ${plan}`;
      await report(sql, "plan", plan);
      expect(await snapshots(plan)).toMatchObject([{ plan_cover_path: `${plan}/keptcover01` }]);

      const overwrite = await covers.upload(kept, Buffer.from("new"), { ...options, upsert: true });
      expect(overwrite.error).not.toBeNull();
      const signed = await covers.createSignedUploadUrl(kept, { upsert: true });
      expect(signed.error).not.toBeNull();
      const removed = await covers.remove([kept, other]);
      expect(removed.error).toBeNull(); // The app's own clean-up doesn't fail over it.
      expect(removed.data?.map((o) => o.name)).toEqual([other]);
      const file = await service.storage.from("plan-covers").download(kept);
      expect(await file.data?.text()).toBe("original");
    } finally {
      await service.storage.from("plan-covers").remove([kept, other]);
      await sql`delete from public.reports where target_id = ${plan}`;
      await sql`delete from public.plans where id = ${plan}`;
    }
  }, 30_000);
});
