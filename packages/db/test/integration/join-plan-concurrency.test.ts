/**
 * Real concurrency proof for join_plan (pgTAP is single-session, so it can't show this).
 *
 * 50 users each open their own Postgres connection and transaction, line up behind an advisory
 * lock "starting gate", and call join_plan on the same 10-spot plan at the same instant. Row
 * locking (SELECT ... FOR NO KEY UPDATE on the plan) must serialise them so exactly 10 get a spot and
 * 40 are waitlisted, with no errors or deadlocks.
 */
import { randomInt, randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

const JOINERS = 50;
const CAPACITY = 10;

const { dbUrl } = inject("supabase");
const runId = randomUUID();
const admin = postgres(dbUrl, { max: 1, onnotice: () => {} });
const userIds: string[] = [];
let hostId = "";

async function createUser(gender: "male" | "female"): Promise<string> {
  const id = randomUUID();
  await admin`
    insert into auth.users (instance_id, id, aud, role, raw_user_meta_data)
    values ('00000000-0000-0000-0000-000000000000', ${id}, 'authenticated', 'authenticated',
            ${admin.json({ concurrency_test: runId })})`;
  await admin`
    update public.profiles
       set first_name = 'Load', gender = ${gender}::public.gender, birth_year = 1995, is_18_confirmed = true
     where id = ${id}`;
  return id;
}

async function createPlan(joinMode: "open" | "approval"): Promise<string> {
  const [row] = await admin<{ id: string }[]>`
    insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience, join_mode, status)
    values (${hostId},
            (select id from public.categories where slug = 'sports'),
            (select id from public.cities where slug = 'lahore'),
            ${"Concurrency " + joinMode + " " + runId.slice(0, 8)},
            now() + interval '2 days', ${CAPACITY}, 'family', ${joinMode}::public.join_mode, 'published')
    returning id`;
  if (!row) throw new Error("plan insert failed");
  return row.id;
}

/** Fire JOINERS parallel join_plan calls released together; returns each call's status. */
async function stampede(planId: string): Promise<string[]> {
  const gate = randomInt(1, 2 ** 31 - 1);
  const pool = postgres(dbUrl, { max: JOINERS, onnotice: () => {} });
  try {
    await admin`select pg_advisory_lock(${gate})`;

    const calls = userIds.map((uid) =>
      pool.begin(async (tx) => {
        // Wait at the starting gate (shared lock blocks while the admin holds the exclusive one).
        await tx`select pg_advisory_xact_lock_shared(${gate})`;
        await tx`select set_config('role', 'authenticated', true),
                        set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: "authenticated" })}, true)`;
        const [row] = await tx<
          { status: string }[]
        >`select (public.join_plan(${planId})).status::text as status`;
        return row?.status ?? "missing";
      }),
    );

    // Wait until all JOINERS transactions are parked on the gate, i.e. truly concurrent.
    const deadline = Date.now() + 30_000;
    for (;;) {
      const [w] = await admin<{ n: number }[]>`
        select count(*)::int as n from pg_locks
         where locktype = 'advisory' and classid = 0 and objid = ${gate} and objsubid = 1 and not granted`;
      if ((w?.n ?? 0) >= JOINERS) break;
      if (Date.now() > deadline)
        throw new Error(`only ${w?.n ?? 0}/${JOINERS} joiners reached the gate`);
      await new Promise((r) => setTimeout(r, 50));
    }

    await admin`select pg_advisory_unlock(${gate})`;
    return await Promise.all(calls);
  } finally {
    await pool.end({ timeout: 5 });
  }
}

function tally(statuses: string[]): Record<string, number> {
  return statuses.reduce<Record<string, number>>(
    (acc, s) => ({ ...acc, [s]: (acc[s] ?? 0) + 1 }),
    {},
  );
}

beforeAll(async () => {
  hostId = await createUser("male");
  for (let i = 0; i < JOINERS; i++) userIds.push(await createUser(i % 2 === 0 ? "male" : "female"));
});

afterAll(async () => {
  // Cascades to profiles, plans and memberships.
  await admin`delete from auth.users where raw_user_meta_data ->> 'concurrency_test' = ${runId}`;
  await admin.end({ timeout: 5 });
});

describe(`join_plan under real concurrency (${JOINERS} connections, ${CAPACITY} spots)`, () => {
  it.each([
    ["approval", "requested"],
    ["open", "approved"],
  ] as const)("%s plan: exactly 10 get a spot, 40 are waitlisted", async (mode, spotStatus) => {
    const planId = await createPlan(mode);
    const statuses = await stampede(planId);

    expect(statuses).toHaveLength(JOINERS);
    expect(tally(statuses)).toEqual({ [spotStatus]: CAPACITY, waitlisted: JOINERS - CAPACITY });

    const rows = await admin<{ status: string; n: number }[]>`
      select status::text, count(*)::int as n from public.plan_members
       where plan_id = ${planId} and role = 'member' group by status order by status`;
    expect(Object.fromEntries(rows.map((r) => [r.status, r.n]))).toEqual({
      [spotStatus]: CAPACITY,
      waitlisted: JOINERS - CAPACITY,
    });

    const [plan] = await admin<{ spots_taken: number; waitlist_count: number; status: string }[]>`
      select spots_taken, waitlist_count, status::text from public.plans where id = ${planId}`;
    expect(plan).toEqual({
      spots_taken: CAPACITY,
      waitlist_count: JOINERS - CAPACITY,
      status: "full",
    });
  });
});
