import {
  anonymousClient,
  categoryIds,
  createTestCity,
  daysFromNow,
  insertPlan,
  INTEGRATION,
  removePlansAndCity,
  signInUser,
  unique,
  type TestUser,
} from "@/app/p/[id]/_lib/integration-support";
import { checkLimits, supabaseLimiterStore } from "@/lib/rate-limit-server";
import { createFamilyLink, resolveFamilyLink, revokeFamilyLink, reportContent } from "@mahol/db";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * W2.5 data paths against the local stack (E2E_SUPABASE=1): reports, family links (logged-out
 * resolve, revoke) and the service-role limiter used by POST /auth/otp. Skipped otherwise.
 */
describe.skipIf(!INTEGRATION)("safety data paths (local Supabase)", () => {
  let admin: TestUser;
  let host: TestUser;
  let male: TestUser;
  let city: { id: string };
  let planId: string;

  beforeAll(async () => {
    [admin, host, male] = await Promise.all([
      signInUser("admin"),
      signInUser("maleHost"),
      signInUser("male"),
    ]);
    city = await createTestCity(admin);
    const [category] = await categoryIds(host.client);
    planId = await insertPlan(host, {
      cityId: city.id,
      categoryId: category!.id,
      title: unique("Safety IT"),
      startsAt: daysFromNow(2),
      meetingPoint: "Gate 2, F-9 Park",
    });
  }, 60_000);

  afterAll(async () => {
    if (admin) await removePlansAndCity(admin, planId ? [planId] : [], city?.id);
  });

  it("report_content creates one open report per target and returns it again", async () => {
    const first = await reportContent(male.client, { type: "plan", id: planId }, "spam", "test");
    expect(first.status).toBe("open");
    expect(first.reporter_id).toBe(male.id);
    const again = await reportContent(male.client, { type: "plan", id: planId }, "other");
    expect(again.id).toBe(first.id);
  });

  it("a family link opens logged out with safe fields, and stops after revoke", async () => {
    const link = await createFamilyLink(host.client, planId);
    const anon = anonymousClient();
    const view = await resolveFamilyLink(anon, link.token);
    expect(view?.plan_title).toMatch(/^Safety IT/);
    expect(view?.venue).toBe("Gate 2, F-9 Park");
    expect(Object.keys(view ?? {})).not.toContain("host_id");
    await revokeFamilyLink(host.client, link.id);
    expect(await resolveFamilyLink(anon, link.token)).toBeNull();
    expect(await resolveFamilyLink(anon, "A".repeat(43))).toBeNull();
  });

  it("only the service role can use the limiter", async () => {
    const { error } = await anonymousClient().rpc("check_rate_limit", {
      p_key: "x",
      p_limit: 1,
      p_window_seconds: 60,
    });
    expect(error).not.toBeNull();

    const adminKey = process.env.E2E_SUPABASE_ADMIN_KEY;
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!adminKey || !url || !/^https?:\/\/(127\.0\.0\.1|localhost)/.test(url)) return;
    const store = supabaseLimiterStore(
      createClient(url, adminKey, { auth: { persistSession: false } }) as never,
      "integration-pepper",
    );
    const rule = { name: unique("otp_it").replace(/-/g, "_"), limit: 2, windowSeconds: 60 };
    const checks = [{ rule, subject: "+923001234567" }];
    expect((await checkLimits(store, checks)).allowed).toBe(true);
    expect((await checkLimits(store, checks)).allowed).toBe(true);
    expect(await checkLimits(store, checks)).toMatchObject({ allowed: false, rule: rule.name });
  });
});
