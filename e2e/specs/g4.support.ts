/**
 * Helpers for the Phase 2.5 G4 specs (consent, account status, moderation notices). People are real
 * accounts with a finished profile that did NOT accept the terms yet (the state of every account from
 * before the terms existed); what a spec needs on top (accepted, accepted an older version, paused,
 * banned, staff) is set explicitly. Everything a person would not do by hand goes through the local
 * admin client; the screens themselves are always driven through the real UI.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  acceptCurrentTerms,
  createFreshUser,
  deleteFreshUser,
  signInFreshWithApi,
  type FreshUser,
} from "../fixtures/auth";
import { adminClient, localSupabase } from "../fixtures/supabase";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { hydrated } from "./_w15/hydration";

export interface Member extends FreshUser {
  /** supabase-js client acting as this person (RLS applies). */
  client: SupabaseClient;
  firstName: string;
}

export type Terms = "none" | "current" | "old";

/** An old terms version, made once, so "a newer version asks again" needs no change to the global setting. */
const OLD_VERSION = "e2e-old";

/** Records an acceptance of an OLDER version only: the person has accepted terms, but not today's. */
export async function acceptOldTerms(userId: string): Promise<void> {
  const admin = adminClient();
  const version = await admin
    .from("legal_document_sets")
    .upsert(
      { version: OLD_VERSION, is_placeholder: true },
      { onConflict: "version", ignoreDuplicates: true },
    );
  if (version.error) throw version.error;
  const accepted = await admin
    .from("legal_acceptances")
    .upsert(
      { user_id: userId, version: OLD_VERSION, locale: "en" },
      { onConflict: "user_id,version", ignoreDuplicates: true },
    );
  if (accepted.error) throw accepted.error;
}

/** A brand-new account with a finished profile (through the real complete_onboarding RPC, as a person would). */
export async function createMember(
  options: {
    firstName?: string;
    gender?: "male" | "female";
    role?: "user" | "moderator" | "admin";
    terms?: Terms;
    locale?: "en" | "ur";
  } = {},
): Promise<Member> {
  const firstName = options.firstName ?? "Sana";
  const locale = options.locale ?? "en";
  const user = await createFreshUser(locale);
  try {
    const { url, publishableKey } = localSupabase();
    const client = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const signedIn = await client.auth.signInWithPassword({
      phone: user.phone,
      password: user.password,
    });
    if (signedIn.error) throw signedIn.error;
    const admin = adminClient();
    const city = await admin
      .from("cities")
      .select("id")
      .eq("is_live", true)
      .order("slug")
      .limit(1)
      .single();
    if (city.error) throw city.error;
    const interests = await admin.from("interests").select("id").limit(3);
    if (interests.error) throw interests.error;
    const onboarded = await client.rpc("complete_onboarding", {
      p_first_name: firstName,
      p_last_initial: "T",
      p_gender: options.gender ?? "female",
      p_is_adult: true,
      p_city_id: city.data.id,
      p_interest_ids: (interests.data ?? []).map((row) => row.id as string),
      p_locale: locale,
    });
    if (onboarded.error) throw onboarded.error;
    if (options.role && options.role !== "user") {
      const promoted = await admin
        .from("profiles")
        .update({ role: options.role })
        .eq("id", user.id);
      if (promoted.error) throw promoted.error;
    }
    const terms = options.terms ?? "none";
    if (terms === "current") await acceptCurrentTerms(client, locale);
    if (terms === "old") await acceptOldTerms(user.id);
    return { ...user, client, firstName };
  } catch (error) {
    await deleteFreshUser(user);
    throw error;
  }
}

export async function removeMembers(...people: Array<Member | undefined>): Promise<void> {
  for (const person of people) {
    if (!person) continue;
    // The account may already be gone (a test that deletes it).
    const { data } = await adminClient().auth.admin.getUserById(person.id);
    if (data.user) await deleteFreshUser(person);
  }
}

/** Pauses or closes an account (or brings it back), as the database sees it after a moderator's action. */
export async function setStatus(
  userId: string,
  status: "active" | "suspended" | "banned",
): Promise<void> {
  const { error } = await adminClient().from("profiles").update({ status }).eq("id", userId);
  if (error) throw error;
}

/** The acceptances recorded for a person: [version, locale]. */
export async function acceptancesOf(userId: string): Promise<Array<[string, string]>> {
  const { data, error } = await adminClient()
    .from("legal_acceptances")
    .select("version, locale")
    .eq("user_id", userId);
  if (error) throw error;
  return (data ?? []).map((row) => [row.version as string, row.locale as string]);
}

export async function currentLegalVersion(): Promise<string> {
  const { data, error } = await adminClient().rpc("get_legal_version");
  if (error) throw error;
  return (data as { version: string }[])[0]!.version;
}

/** A browser context signed in as this person, in `locale`, WITHOUT accepting the terms (unless `acceptTerms`). */
export async function openAs(
  context: BrowserContext,
  person: FreshUser,
  options: { locale?: "en" | "ur"; acceptTerms?: boolean; baseURL: string },
): Promise<void> {
  await signInFreshWithApi(context, person, { acceptTerms: options.acceptTerms ?? false });
  if (options.locale) {
    await context.addCookies([
      { name: "NEXT_LOCALE", value: options.locale, url: options.baseURL },
    ]);
  }
}

export const pathOf = (page: Page) => new URL(page.url()).pathname;
export const searchOf = (page: Page) => new URL(page.url()).search;

// ---------------------------------------------------------------------------------------------
// The admin console: taking action on a report
// ---------------------------------------------------------------------------------------------

export const ACTION_LABEL = {
  dismiss: "Dismiss",
  warn: "Warn",
  hide_content: "Hide content",
  suspend: "Suspend account",
  ban: "Ban account",
} as const;
export type Action = keyof typeof ACTION_LABEL;

/** Opens the reports queue and the "Take action" dialog of one report. */
export async function openActionDialog(page: Page, reportId: string) {
  await page.goto("/admin/reports");
  const card = page.locator(`[data-testid="report-card"][data-report-id="${reportId}"]`);
  const open = card.getByRole("button", { name: "Take action" });
  await hydrated(open);
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Take action on this report" });
  await dialog.waitFor();
  return { card, dialog };
}

/** Clicks a choice card (the radio itself is visually hidden) by its value. */
export async function chooseCard(dialog: Locator, value: string) {
  await dialog
    .locator("label")
    .filter({ has: dialog.page().locator(`input[value="${value}"]`) })
    .click();
}

/** Chooses an action in the open dialog; the "what the person will be told" preview shows at once. */
export async function chooseAction(dialog: Locator, action: Action) {
  await chooseCard(dialog, action);
  return dialog.getByTestId("notice-preview");
}

/** Saves the decision in the open dialog and waits for the confirmation. */
export async function saveDecision(page: Page, dialog: Locator, note?: string) {
  if (note) await dialog.getByLabel("Note").fill(note);
  await dialog.getByRole("button", { name: "Save decision" }).click();
  await page.getByText("Decision saved.").first().waitFor();
}

/** The notification rows a person has, newest first: [type, payload]. */
export async function notificationsOf(
  userId: string,
): Promise<Array<[string, Record<string, unknown>]>> {
  const { data, error } = await adminClient()
    .from("notifications")
    .select("type, payload, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((row) => [row.type as string, row.payload as Record<string, unknown>]);
}
