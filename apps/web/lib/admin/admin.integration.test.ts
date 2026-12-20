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
  searchPlans,
  searchUsers,
  setRateLimitOverrides,
  weekendPlanCounts,
} from "./rpc";

/**
 * The admin console's data layer against the real database: the role checks inside the functions, the
 * shapes PostgREST really returns, and the audit trail. Runs as the seeded regular user and admin (RLS and
 * the function checks apply; no service key). Needs the local stack and E2E_SUPABASE=1; skipped otherwise.
 * The moderator and ambassador paths are covered by pgTAP (supabase/tests/210_admin_console.test.sql).
 */
describe.skipIf(!INTEGRATION)("admin console data (local Supabase)", () => {
  let admin: TestUser;
  let user: TestUser;
  let femaleHost: TestUser;
  let city: { id: string; slug: string };
  let category: { id: string; slug: string };
  const planIds: string[] = [];
  // seed.sql raises every limit for local and CI. Saving overrides replaces the whole object, so the
  // original is put back afterwards; other test files run against the same database in parallel.
  let originalLimits: Record<string, number> = {};

  beforeAll(async () => {
    [admin, user, femaleHost] = await Promise.all([
      signInUser("admin"),
      signInUser("male"),
      signInUser("femaleHost"),
    ]);
    city = await createTestCity(admin);
    category = (await categoryIds(admin.client)).find((c) => c.slug !== "womens-circles")!;
    originalLimits = (await loadRateLimitOverrides(admin.client)) as Record<string, number>;
  });

  afterAll(async () => {
    await removePlansAndCity(admin, planIds, city?.id);
    await setRateLimitOverrides(admin.client, originalLimits).catch(() => undefined);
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
    expect(await refusal(searchUsers(user.client, { query: "a" }))).toBe("forbidden");
    expect(await refusal(searchPlans(user.client, { query: "a" }))).toBe("forbidden");
    expect(await refusal(findHosts(user.client, { query: "a" }))).toBe("forbidden");
    expect(await refusal(weekendPlanCounts(user.client, new Date(), daysFromNow(2)))).toBe(
      "forbidden",
    );
    expect(await refusal(setRateLimitOverrides(user.client, { plan_create: 99 }))).toBe(
      "forbidden",
    );
    expect(await refusal(loadReports(user.client, "open"))).toBe("forbidden");
  });

  it("a regular user cannot read the audit log, reports or verification queue rows", async () => {
    // RLS answers with no rows rather than an error for plain selects.
    expect((await loadAuditLog(user.client, {})).items).toEqual([]);
    expect(await loadVerifications(user.client, "pending")).toEqual([]);
  });

  it("searches people by name, id and the last four digits of the phone, never returning the number", async () => {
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

  it("lists only verified, active hosts for the ambassador tools", async () => {
    const byPhone = await findHosts(admin.client, { phones: [PHONES.femaleHost] });
    expect(byPhone.map((h) => h.id)).toEqual([femaleHost.id]);
    expect(byPhone[0]?.phone_last4).toBe(PHONES.femaleHost.slice(-4));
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

  it("saves rate-limit overrides, audits them, and reads them back", async () => {
    // One below the current limit: visible in the log, yet nobody is throttled meanwhile.
    const changed = { ...originalLimits, plan_create: (originalLimits.plan_create ?? 1000) - 1 };
    await setRateLimitOverrides(admin.client, changed);
    expect(await loadRateLimitOverrides(admin.client)).toEqual(changed);
    const log = await loadAuditLog(admin.client, { group: "settings" });
    const entry = log.items.find((e) => e.action === "settings.rate_limits");
    expect(entry?.actor?.id).toBe(admin.id);
    expect(JSON.stringify(entry?.metadata)).toContain(String(changed.plan_create));

    expect(await refusal(setRateLimitOverrides(admin.client, { "Bad Name": 5 }))).toBe(
      "invalid_input",
    );
    expect(await refusal(setRateLimitOverrides(admin.client, { plan_create: 0 }))).toBe(
      "invalid_input",
    );
    await setRateLimitOverrides(admin.client, originalLimits);
    expect(await loadRateLimitOverrides(admin.client)).toEqual(originalLimits);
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
