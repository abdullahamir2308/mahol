/**
 * Mixed real-parallel stampede on one plan: join_plan, decide_request (approve + decline),
 * cancel_membership (spot holders and waitlisted), promote_waitlist and the host raising/lowering
 * capacity, all released at the same instant on separate connections.
 *
 * Invariants checked after every round:
 *  - spots_taken = count(requested, approved) <= capacity; waitlist_count = count(waitlisted);
 *    status is full exactly when spots_taken >= capacity
 *  - no deadlocks (40P01) and no constraint violations; only expected business errors
 *  - waitlist order: promoted original waiters form a prefix of the original queue, and no
 *    newcomer holds a spot while an earlier waiter is still waiting
 */
import { randomInt, randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

const CAPACITY = 10;
const INITIAL_JOINERS = 30; // 10 requested + 20 waitlisted
const NEW_JOINERS = 10;
const ROUNDS = 3;
// Business errors that are legitimate outcomes of racing operations (e.g. approving a request that
// was cancelled a moment earlier, lowering capacity below the spots taken).
const ALLOWED_ERRORS = new Set(["P0001", "22023"]);

const { dbUrl } = inject("supabase");
const runId = randomUUID();
const admin = postgres(dbUrl, { max: 1, onnotice: () => {} });
let hostId = "";
const users: string[] = [];

type Sql = postgres.TransactionSql;
type Outcome = { label: string; ok: boolean; code?: string; message?: string };

async function createUser(gender: "male" | "female"): Promise<string> {
  const id = randomUUID();
  await admin`
    insert into auth.users (instance_id, id, aud, role, raw_user_meta_data)
    values ('00000000-0000-0000-0000-000000000000', ${id}, 'authenticated', 'authenticated',
            ${admin.json({ stampede_test: runId })})`;
  await admin`
    update public.profiles
       set first_name = 'Load', gender = ${gender}::public.gender, birth_year = 1995, is_18_confirmed = true
     where id = ${id}`;
  return id;
}

async function asUser(tx: Sql, uid: string): Promise<void> {
  await tx`select set_config('role', 'authenticated', true),
                  set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: "authenticated" })}, true)`;
}

/** Run every op on its own connection + transaction, released together by an advisory-lock gate. */
async function releaseTogether(
  ops: { label: string; uid: string; run: (tx: Sql) => Promise<unknown> }[],
): Promise<Outcome[]> {
  const gate = randomInt(1, 2 ** 31 - 1);
  const pool = postgres(dbUrl, { max: ops.length, onnotice: () => {} });
  try {
    await admin`select pg_advisory_lock(${gate})`;
    const pending = ops.map((op) =>
      pool
        .begin(async (tx) => {
          await tx`select pg_advisory_xact_lock_shared(${gate})`;
          await asUser(tx, op.uid);
          await op.run(tx);
        })
        .then(
          (): Outcome => ({ label: op.label, ok: true }),
          (e: { code?: string; message?: string }): Outcome => ({
            label: op.label,
            ok: false,
            code: e.code,
            message: e.message,
          }),
        ),
    );
    const deadline = Date.now() + 30_000;
    for (;;) {
      const [w] = await admin<{ n: number }[]>`
        select count(*)::int as n from pg_locks
         where locktype = 'advisory' and classid = 0 and objid = ${gate} and objsubid = 1 and not granted`;
      if ((w?.n ?? 0) >= ops.length) break;
      if (Date.now() > deadline)
        throw new Error(`only ${w?.n ?? 0}/${ops.length} ops reached the gate`);
      await new Promise((r) => setTimeout(r, 25));
    }
    await admin`select pg_advisory_unlock(${gate})`;
    return await Promise.all(pending);
  } finally {
    await pool.end({ timeout: 5 });
  }
}

async function memberRows(planId: string) {
  return admin<{ id: string; user_id: string; status: string; requested_at: Date }[]>`
    select id, user_id, status::text as status, requested_at from public.plan_members
     where plan_id = ${planId} and role = 'member' order by requested_at, id`;
}

beforeAll(async () => {
  hostId = await createUser("male");
  for (let i = 0; i < INITIAL_JOINERS + NEW_JOINERS; i++)
    users.push(await createUser(i % 2 === 0 ? "female" : "male"));
});

afterAll(async () => {
  await admin`delete from auth.users where raw_user_meta_data ->> 'stampede_test' = ${runId}`;
  await admin.end({ timeout: 5 });
});

describe("mixed membership stampede (real parallel connections)", () => {
  it.each(Array.from({ length: ROUNDS }, (_, i) => i + 1))(
    "round %i keeps every invariant",
    async (round) => {
      const [plan] = await admin<{ id: string }[]>`
      insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience, join_mode, status)
      values (${hostId}, (select id from public.categories where slug = 'sports'),
              (select id from public.cities where slug = 'lahore'),
              ${`Stampede ${round} ${runId.slice(0, 8)}`}, now() + interval '2 days', ${CAPACITY}, 'family', 'approval', 'published')
      returning id`;
      if (!plan) throw new Error("plan insert failed");
      const planId = plan.id;

      // Phase 1 (sequential): 10 requested, 20 waitlisted in a known order.
      for (const uid of users.slice(0, INITIAL_JOINERS)) {
        await admin.begin(async (tx) => {
          await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid })}, true)`;
          await tx`select public.join_plan(${planId})`;
        });
      }
      const before = await memberRows(planId);
      const requested = before.filter((m) => m.status === "requested");
      const waitlist = before.filter((m) => m.status === "waitlisted");
      expect(requested).toHaveLength(CAPACITY);
      expect(waitlist).toHaveLength(INITIAL_JOINERS - CAPACITY);

      // Phase 2 (parallel): everything at once.
      const cancelWaiting = new Set([2, 5, 8, 11, 14].map((i) => waitlist[i]!.user_id));
      const ops = [
        ...requested.slice(0, 4).map((m) => ({
          label: "approve",
          uid: hostId,
          run: (tx: Sql) => tx`select public.decide_request(${m.id}, true)`,
        })),
        ...requested.slice(4, 7).map((m) => ({
          label: "decline",
          uid: hostId,
          run: (tx: Sql) => tx`select public.decide_request(${m.id}, false)`,
        })),
        ...requested.slice(7, 10).map((m) => ({
          label: "cancel-requested",
          uid: m.user_id,
          run: (tx: Sql) => tx`select public.cancel_membership(${planId}, 'stampede')`,
        })),
        ...[...cancelWaiting].map((uid) => ({
          label: "cancel-waitlisted",
          uid,
          run: (tx: Sql) => tx`select public.cancel_membership(${planId}, null)`,
        })),
        ...users.slice(INITIAL_JOINERS).map((uid) => ({
          label: "join",
          uid,
          run: (tx: Sql) => tx`select public.join_plan(${planId})`,
        })),
        ...[1, 2, 3].map(() => ({
          label: "promote",
          uid: hostId,
          run: (tx: Sql) => tx`select public.promote_waitlist(${planId})`,
        })),
        ...[14, 12, 6].map((capacity) => ({
          label: `capacity-${capacity}`,
          uid: hostId,
          run: (tx: Sql) => tx`update public.plans set capacity = ${capacity} where id = ${planId}`,
        })),
      ];

      const outcomes = await releaseTogether(ops);
      const failures = outcomes.filter((o) => !o.ok);
      if (process.env.STAMPEDE_DEBUG) {
        const after = await memberRows(planId);
        const [cap] = await admin<
          { capacity: number }[]
        >`select capacity from public.plans where id = ${planId}`;
        console.log(
          `round ${round}: capacity=${cap?.capacity}`,
          failures.map((f) => `${f.label}:${f.code}:${f.message}`),
          after.reduce<Record<string, number>>(
            (acc, m) => ({ ...acc, [m.status]: (acc[m.status] ?? 0) + 1 }),
            {},
          ),
        );
      }
      expect(
        failures.filter((f) => f.code === "40P01"),
        "no deadlocks",
      ).toEqual([]);
      expect(
        failures.filter((f) => !ALLOWED_ERRORS.has(f.code ?? "")),
        "only expected business errors",
      ).toEqual([]);
      // Ops that cannot legitimately fail.
      expect(outcomes.filter((o) => !o.ok && /^(join|promote|cancel-)/.test(o.label))).toEqual([]);

      // Counters and status.
      const [p] = await admin<
        { capacity: number; spots_taken: number; waitlist_count: number; status: string }[]
      >`
      select capacity, spots_taken, waitlist_count, status::text as status from public.plans where id = ${planId}`;
      const after = await memberRows(planId);
      const holding = after.filter(
        (m) => m.status === "requested" || m.status === "approved",
      ).length;
      const waiting = after.filter((m) => m.status === "waitlisted").length;
      expect(p!.spots_taken).toBe(holding);
      expect(p!.waitlist_count).toBe(waiting);
      expect(holding).toBeLessThanOrEqual(p!.capacity);
      expect(p!.status).toBe(holding >= p!.capacity ? "full" : "published");

      // Waitlist order.
      const statusOf = new Map(after.map((m) => [m.user_id, m.status]));
      const queue = waitlist.map((m) => m.user_id).filter((uid) => !cancelWaiting.has(uid));
      const promoted = queue.map(
        (uid) => statusOf.get(uid) === "requested" || statusOf.get(uid) === "approved",
      );
      const firstStillWaiting = promoted.indexOf(false);
      if (firstStillWaiting !== -1) {
        expect(
          promoted.slice(firstStillWaiting).some(Boolean),
          "promoted waiters form a prefix of the queue",
        ).toBe(false);
        const newcomersWithSpot = users
          .slice(INITIAL_JOINERS)
          .filter((uid) => statusOf.get(uid) === "requested" || statusOf.get(uid) === "approved");
        expect(newcomersWithSpot, "no newcomer jumps an earlier waiter").toEqual([]);
      }
    },
  );
});
