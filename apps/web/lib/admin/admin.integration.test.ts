import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  categoryIds,
  createTestCity,
  daysFromNow,
  insertPlan,
  INTEGRATION,
  PHONES,
  removePlansAndCity,
  signInUser,
  unique,
  type TestUser,
} from "../../app/p/[id]/_lib/integration-support";
import { randomUUID } from "node:crypto";
import { adminErrorKey } from "./errors";
import {
  loadAuditLog,
  loadRateLimitOverrides,
  loadReports,
  loadSlaSummary,
  loadVerifications,
} from "./queries";
import {
  createPlanForHost,
  findHosts,
  patchRateLimitOverrides,
  searchPlans,
  searchUsers,
  viewVerification,
  weekendPlanCounts,
} from "./rpc";

/**
 * The admin console's data layer against the real database: the role checks inside the functions, the
 * shapes PostgREST really returns, and the audit trail. Runs as the seeded regular user and admin (RLS and
 * the function checks apply; no service key). Needs the local stack and E2E_SUPABASE=1; skipped otherwise.
 * The moderator and ambassador paths, hide_from_men, the lookup limit and the verification audit trail are
 * covered by pgTAP (supabase/tests/210_admin_console.test.sql).
 *
 * Set-up is kept small on purpose: two sign-ins (shared with the other integration files through the
 * session cache in integration-support.ts, so none of them waits for a new code) and no writes to shared
 * settings. The rate-limit test changes a name the seed does not set and puts it back.
 */
describe.skipIf(!INTEGRATION)("admin console data (local Supabase)", () => {
  let admin: TestUser;
  let femaleHost: TestUser;
  let city: { id: string; slug: string };
  let category: { id: string; slug: string };
  const planIds: string[] = [];

  beforeAll(async () => {
    [admin, femaleHost] = await Promise.all([signInUser("admin"), signInUser("femaleHost")]);
    city = await createTestCity(admin);
    category = (await categoryIds(admin.client)).find((c) => c.slug !== "womens-circles")!;
  });

  afterAll(async () => {
    await removePlansAndCity(admin, planIds, city?.id);
  });

  async function refusal(promise: Promise<unknown>) {
    const error = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error, "the call should have been refused").not.toBeNull();
    return adminErrorKey(error);
  }

  it("refuses a regular user on every admin function", async () => {
    const user = await signInUser("male");
    expect(await refusal(searchUsers(user.client, { query: "a" }))).toBe("forbidden");
    expect(await refusal(searchPlans(user.client, { query: "a" }))).toBe("forbidden");
    expect(await refusal(findHosts(user.client, { query: "a" }))).toBe("forbidden");
    expect(await refusal(weekendPlanCounts(user.client, new Date(), daysFromNow(2)))).toBe(
      "forbidden",
    );
    expect(await refusal(patchRateLimitOverrides(user.client, { plan_create: 99 }))).toBe(
      "forbidden",
    );
    expect(await refusal(viewVerification(user.client, randomUUID()))).toBe("forbidden");
    expect(await refusal(loadReports(user.client, "open"))).toBe("forbidden");
  });

  it("a regular user cannot read the audit log, reports or verification queue rows", async () => {
    const user = await signInUser("male");
    // RLS answers with no rows rather than an error for plain selects.
    expect((await loadAuditLog(user.client, {})).items).toEqual([]);
    expect(await loadVerifications(user.client, "pending")).toEqual([]);
  });

  it("searches people by name, id and the last four digits of the phone, never returning the number", async () => {
    const user = await signInUser("male");
    const byPhone = await searchUsers(admin.client, { query: PHONES.male.slice(-4) });
    const me = byPhone.find((row) => row.id === user.id);
    expect(me?.phone_last4).toBe(PHONES.male.slice(-4));
    expect(Object.keys(me ?? {})).not.toContain("phone");
    expect(JSON.stringify(byPhone)).not.toContain(PHONES.male.slice(1));

    const byId = await searchUsers(admin.client, { ids: [user.id, femaleHost.id] });
    expect(byId.map((r) => r.id).sort()).toEqual([user.id, femaleHost.id].sort());
    expect(
      (await searchUsers(admin.client, { role: "admin", limit: 5 })).every(
        (r) => r.role === "admin",
      ),
    ).toBe(true);
  });

  it("lists only verified, active hosts for the ambassador tools, one call for many phones", async () => {
    const user = await signInUser("male");
    const digits = PHONES.femaleHost.replace(/\D/g, "");
    // Several numbers in ONE call: only the verified host comes back, with the number that matched.
    const byPhone = await findHosts(admin.client, {
      phones: [PHONES.femaleHost, PHONES.male, "+923999999999"],
    });
    expect(byPhone.map((h) => h.id)).toEqual([femaleHost.id]);
    expect(byPhone[0]?.phone_last4).toBe(PHONES.femaleHost.slice(-4));
    expect(byPhone[0]?.matched_phone).toBe(digits);
    expect(byPhone[0]?.name_hidden).toBe(false);
    expect(byPhone[0]?.first_name).toBeTruthy();
    // A name search never returns a phone number, not even a matched one.
    const byName = await findHosts(admin.client, { query: byPhone[0]!.first_name! });
    expect(byName.length).toBeGreaterThan(0);
    expect(byName.every((h) => h.matched_phone === null)).toBe(true);
    expect(await findHosts(admin.client, { ids: [user.id] })).toEqual([]);
    expect(await findHosts(admin.client, { phones: ["+923999999999"] })).toEqual([]);
    expect(await findHosts(admin.client, { ids: [femaleHost.id] })).toHaveLength(1);
  });

  it("creates a plan on behalf of a host, once, and counts it for the weekend checklist", async () => {
    const title = unique("IT on behalf");
    const startsAt = daysFromNow(3).toISOString();
    const payload = {
      hostId: femaleHost.id,
      categoryId: category.id,
      cityId: city.id,
      title,
      description: null,
      startsAt,
      endsAt: null,
      areaName: "IT Area",
      meetingPoint: "IT gate",
      mapsUrl: null,
      capacity: 6,
      costPerPersonPkr: 0,
      costNote: null,
      audience: "women_only" as const,
      joinMode: "approval" as const,
      skillLevel: "any" as const,
    };
    const planId = await createPlanForHost(admin.client, payload);
    planIds.push(planId);

    // The host is told, once, and the notification points at the plan.
    const { data: told, error: toldError } = await femaleHost.client
      .from("notifications")
      .select("type, payload")
      .eq("type", "plan_created_on_behalf")
      .order("created_at", { ascending: false })
      .limit(20);
    expect(toldError).toBeNull();
    const mine = (told ?? []).filter(
      (n) => (n.payload as { plan_id?: string } | null)?.plan_id === planId,
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]?.payload).toMatchObject({ plan_id: planId, plan_title: title });

    const [found] = await searchPlans(admin.client, { query: title });
    expect(found).toMatchObject({
      id: planId,
      host_id: femaleHost.id,
      status: "published",
      audience: "women_only",
    });

    const counts = await weekendPlanCounts(admin.client, new Date(), daysFromNow(7));
    expect(counts.find((c) => c.city_id === city.id && c.category_id === category.id)?.plans).toBe(
      1,
    );

    expect(await refusal(createPlanForHost(admin.client, payload))).toBe("duplicate_plan");
    expect(
      await refusal(
        createPlanForHost(admin.client, {
          ...payload,
          title: unique("IT past"),
          startsAt: daysFromNow(-1).toISOString(),
        }),
      ),
    ).toBe("starts_in_past");
    expect(
      await refusal(
        createPlanForHost(admin.client, {
          ...payload,
          title: unique("IT men"),
          audience: "men_only",
        }),
      ),
    ).toBe("host_not_allowed");

    const log = await loadAuditLog(admin.client, { group: "plan" });
    expect(
      log.items.some(
        (entry) => entry.action === "plan.create_on_behalf" && entry.targetId === planId,
      ),
    ).toBe(true);
  });

  it("identical calls at the same moment create one plan (the rest are refused as repeats)", async () => {
    const payload = {
      hostId: femaleHost.id,
      categoryId: category.id,
      cityId: city.id,
      title: unique("IT race"),
      description: null,
      startsAt: daysFromNow(5).toISOString(),
      endsAt: null,
      areaName: "IT Area",
      meetingPoint: "IT gate",
      mapsUrl: null,
      capacity: 6,
      costPerPersonPkr: 0,
      costNote: null,
      audience: "family" as const,
      joinMode: "approval" as const,
      skillLevel: "any" as const,
    };
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => createPlanForHost(admin.client, payload)),
    );
    for (const result of results) if (result.status === "fulfilled") planIds.push(result.value);
    const created = results.filter((r) => r.status === "fulfilled");
    const refused = results.filter((r) => r.status === "rejected");
    expect(created).toHaveLength(1);
    expect(refused.map((r) => adminErrorKey((r as PromiseRejectedResult).reason))).toEqual(
      Array(5).fill("duplicate_plan"),
    );
    expect(
      (await searchPlans(admin.client, { query: payload.title })).filter(
        (p) => p.status !== "cancelled",
      ),
    ).toHaveLength(1);
  });

  it("a plan another host made is found too, whatever its audience", async () => {
    const title = unique("IT women only");
    const id = await insertPlan(femaleHost, {
      cityId: city.id,
      categoryId: category.id,
      title,
      startsAt: daysFromNow(4),
      audience: "women_only",
    });
    planIds.push(id);
    expect(
      (await searchPlans(admin.client, { query: title, status: "published" })).map((p) => p.id),
    ).toEqual([id]);
    expect(
      await searchPlans(admin.client, {
        query: title,
        cityId: "00000000-0000-4000-8000-0000000000ff",
      }),
    ).toEqual([]);
  });

  it("patches one rate limit, keeps the others, audits the change, and refuses numbers above the maximum", async () => {
    // host_lookup is not set by the seed (which raises the other six), so changing it and putting it back
    // leaves every shared setting exactly as it was.
    const before = (await loadRateLimitOverrides(admin.client)) as Record<string, number>;
    const restore = before.host_lookup ?? null;
    try {
      await patchRateLimitOverrides(admin.client, { host_lookup: 9_999 });
      expect(await loadRateLimitOverrides(admin.client)).toEqual({ ...before, host_lookup: 9_999 });
      const log = await loadAuditLog(admin.client, { group: "settings" });
      const entry = log.items.find((e) => e.action === "settings.rate_limits");
      expect(entry?.actor?.id).toBe(admin.id);
      expect(entry?.metadata).toMatchObject({ patch: { host_lookup: 9_999 } });
    } finally {
      await patchRateLimitOverrides(admin.client, { host_lookup: restore });
    }
    expect(await loadRateLimitOverrides(admin.client)).toEqual(before);

    for (const bad of <Record<string, number>[]>[
      { host_lookup: 10_001 },
      { msg: 61 },
      { plan_create: 1_000_000 },
      { plan_create: 0 },
      { "Bad Name": 5 },
      { not_a_limit: 5 },
    ]) {
      expect(await refusal(patchRateLimitOverrides(admin.client, bad))).toBe("invalid_input");
    }
    expect(await loadRateLimitOverrides(admin.client)).toEqual(before);
  });

  it("opening a verification that does not exist is a not-found, with nothing signed or audited", async () => {
    expect(await refusal(viewVerification(admin.client, randomUUID()))).toBe("not_found");
  });

  it("reads the audit log with a (time, id) cursor that never repeats a row", async () => {
    const first = await loadAuditLog(admin.client, {});
    expect(first.items.length).toBeGreaterThan(0);
    const head = first.items[0]!;
    const next = await loadAuditLog(admin.client, {
      before: { createdAt: head.createdAt, id: head.id },
    });
    expect(next.items.some((e) => e.id === head.id)).toBe(false);
    expect(next.items[0]?.id).toBe(first.items[1]?.id);
  });

  it("reads the reports queue and the SLA numbers", async () => {
    const open = await loadReports(admin.client, "open");
    expect(Array.isArray(open.items)).toBe(true);
    const sla = await loadSlaSummary(admin.client);
    expect(sla.openCount).toBe(open.items.length);
    expect(sla.windows.map((w) => w.days)).toEqual([7, 30]);
  });
});
