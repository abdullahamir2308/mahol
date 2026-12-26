/**
 * The words of the chat filter (Phase 2.6 follow-ups): a moderator lists, adds, switches off and removes them, in
 * English and Urdu; every change is audited. Who may open the page is in admin.spec.ts.
 */
import { expect, test } from "@playwright/test";
import { signInFreshWithApi } from "../fixtures/auth";
import { expectNoSeriousA11yViolations } from "../fixtures/axe";
import { adminClient, REMOTE_SKIP_REASON, REMOTE_TARGET } from "../fixtures/supabase";
import { texts } from "../fixtures/texts";
import { hydrated } from "./_w15/hydration";
import { createPerson, removePeople, unique } from "./admin.support";

test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);

for (const locale of ["en", "ur"] as const) {
  const t = texts(locale);

  test(`a moderator manages the words of the chat filter (${locale})`, async ({ page }) => {
    const admin = adminClient();
    const typed = unique(`E2E  Word ${locale}`);
    const word = typed.replace(/\s+/g, " ").toLowerCase();
    const moderator = await createPerson("Mona", "moderator");
    const stored = async () =>
      (await admin.from("moderation_terms").select("is_active").eq("term", word)).data;
    try {
      const url = test.info().project.use.baseURL!;
      await page.context().addCookies([{ name: "NEXT_LOCALE", value: locale, url }]);
      await signInFreshWithApi(page.context(), moderator);
      await page.goto("/admin/words");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("admin.words.title"));
      // A migration fills the list, so the filter works everywhere from the start.
      const list = page.getByTestId("word-list");
      await expect(list.getByText("sugar daddy", { exact: true })).toBeVisible();

      const field = page.getByLabel(t("admin.words.add.label"));
      const add = page.getByRole("button", { name: t("admin.words.add.submit"), exact: true });
      await hydrated(add);
      await add.click();
      await expect(page.getByText(t("admin.errors.invalid_word"))).toBeVisible();
      await field.fill(typed);
      await add.click();
      const row = list.getByRole("listitem").filter({ hasText: word });
      await expect(row).toBeVisible();
      await expect(field).toHaveValue("");
      await field.fill(word);
      await add.click();
      await expect(page.getByText(t("admin.errors.word_exists"))).toBeVisible();
      await expectNoSeriousA11yViolations(page, `chat filter, ${locale}`);

      const button = (key: string) =>
        row.getByRole("button", { name: t(`admin.words.list.${key}`, { word }) });
      await button("switchOffNamed").click();
      await expect(row.getByText(t("admin.words.list.off"), { exact: true })).toBeVisible();
      expect(await stored()).toEqual([{ is_active: false }]);
      await button("switchOnNamed").click();
      await expect(button("switchOffNamed")).toBeVisible();
      expect(await stored()).toEqual([{ is_active: true }]);
      await button("removeNamed").click();
      await expect(row).toHaveCount(0);
      expect(await stored()).toEqual([]);

      const { data: audit } = await admin
        .from("audit_log")
        .select("action")
        .eq("actor_id", moderator.id)
        .eq("target_type", "moderation_terms")
        .order("created_at");
      expect((audit ?? []).map((row) => row.action.split(".")[1])).toEqual([
        "insert",
        "update",
        "update",
        "delete",
      ]);
    } finally {
      await admin.from("moderation_terms").delete().eq("term", word);
      await removePeople(moderator);
    }
  });
}
