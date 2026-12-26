/**
 * Admin console, Settings (admin only): opening a city and the rate limits. The limits are one stored object for
 * the whole database, and chat.spec.ts changes it too: run at the same time, one put back what the other had
 * just set. So this runs alone, after everything else.
 */
import { expect, test } from "@playwright/test";
import { findUserIdByPhone, signInWithApi } from "../fixtures/auth";
import { adminClient, REMOTE_SKIP_REASON, REMOTE_TARGET } from "../fixtures/supabase";
import { hydrated } from "./_w15/hydration";
import { auditRows } from "./admin.support";

test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);

test.describe("settings", () => {
  test("an admin switches a city live and edits a rate limit; both are audited", async ({
    page,
  }) => {
    const admin = adminClient();
    const slug = `e2e-${Date.now().toString(36)}`;
    const { data: city, error } = await admin
      .from("cities")
      .insert({ slug, name_en: `E2E City ${slug}`, name_ur: "ای ٹو ای", is_live: false })
      .select("id")
      .single();
    if (error) throw error;
    const adminId = await findUserIdByPhone("+923000000003");
    // seed.sql raises every limit for local and CI, because the other specs reuse a few seeded users.
    // This test changes only host_lookup (the seed does not set it, and 5,000 is more generous than the
    // default), so nobody is throttled meanwhile, and puts the stored object back exactly as it was.
    const { data: before } = await admin
      .from("app_settings")
      .select("rate_limits")
      .eq("id", true)
      .single();
    const originalLimits = (before?.rate_limits ?? {}) as Record<string, number>;
    const storedLimits = async () =>
      (await admin.from("app_settings").select("rate_limits").eq("id", true).single()).data
        ?.rate_limits;
    try {
      await signInWithApi(page.context(), 3);
      await page.goto("/admin/settings");
      const toggle = page.getByRole("switch", { name: `Show E2E City ${slug} in the app` });
      await hydrated(toggle);
      await toggle.click();
      await expect(page.getByText("Updated.")).toBeVisible();
      await expect(page.getByTestId(`live-city-${city.id}`)).toContainText("Live");
      const { data: row } = await admin.from("cities").select("is_live").eq("id", city.id).single();
      expect(row?.is_live).toBe(true);
      expect((await auditRows("cities.update", city.id)).length).toBeGreaterThanOrEqual(1);

      // Rate limits: each field has its own maximum, and only changed fields are saved.
      const save = page.getByRole("button", { name: "Save limits" });
      const input = page.getByLabel("Host phone lookups per ambassador per day");
      await expect(input).toHaveAttribute("placeholder", "2000");
      await expect(page.getByText("Highest you can set: 10,000.")).toBeVisible();
      await save.click();
      await expect(page.getByText("Nothing changed yet. Edit a field first.")).toBeVisible();
      await input.fill("10001");
      await save.click();
      await expect(
        page.getByText("Enter a whole number from 1 to 10,000, or leave it empty."),
      ).toBeVisible();
      expect(await storedLimits()).toEqual(originalLimits);
      await input.fill("5000");
      await save.click();
      await expect(page.getByText("Limits saved.")).toBeVisible();
      // The database merged the patch: the seed's other limits are untouched.
      expect(await storedLimits()).toEqual({ ...originalLimits, host_lookup: 5000 });
      const { data: logged } = await admin
        .from("audit_log")
        .select("metadata")
        .eq("action", "settings.rate_limits")
        .eq("actor_id", adminId!)
        .order("created_at", { ascending: false })
        .limit(1);
      expect(logged?.[0]?.metadata).toMatchObject({ patch: { host_lookup: 5000 } });

      // An emptied field removes that override (and only that one).
      await input.fill("");
      await save.click();
      await expect(page.getByText("Limits saved.").first()).toBeVisible();
      await expect.poll(storedLimits).toEqual(originalLimits);
    } finally {
      await admin.from("app_settings").update({ rate_limits: originalLimits }).eq("id", true);
      await admin.from("cities").delete().eq("id", city.id);
    }
  });
});
