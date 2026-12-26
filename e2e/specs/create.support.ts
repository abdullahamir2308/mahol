/**
 * Shared helpers for the W1.6 specs (create plan, requests, My plans, profile). They drive the real
 * UI like a person does: the S6 stepper, the share sheet, S7 requests. Setup and cleanup that a
 * person would not do by hand (deleting what a spec created) goes through the local admin client.
 */
import { expect, type Page } from "@playwright/test";
import { chooseCity } from "../fixtures/auth";
import { adminClient } from "../fixtures/supabase";
import { hydrated } from "./_w15/hydration";

export const unique = (prefix: string) =>
  `${prefix} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** "YYYY-MM-DDTHH:mm" on the Pakistan wall clock, `days` from now: what a datetime-local field takes. */
export function karachiWall(days: number, hour = 18, minute = 0): string {
  const at = new Date(Date.now() + days * 86_400_000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${parts}T${pad(hour)}:${pad(minute)}`;
}

export interface PlanAnswers {
  category: string;
  title: string;
  city: string;
  /** From karachiWall(). */
  startsAt: string;
  area: string;
  meetingPoint: string;
  capacity?: number;
  /** Total cost in PKR for everyone (the form splits it). */
  costTotal?: number;
  joinMode?: "You approve" | "Open";
  audience: "family" | "women_only" | "men_only";
  description?: string;
}

export const STEP_HEADINGS = {
  what: "Cover and title",
  when: "When and where",
  spots: "Spots and cost",
  audience: "Who can join",
  review: "Review and publish",
} as const;

export const next = (page: Page) => page.getByRole("button", { name: "Next", exact: true });

export async function stepHeading(page: Page, step: keyof typeof STEP_HEADINGS) {
  await expect(page.getByRole("heading", { level: 2, name: STEP_HEADINGS[step] })).toBeVisible();
}

export async function openCreate(page: Page) {
  await page.goto("/create");
  await expect(page.getByRole("heading", { level: 1, name: "Host a plan" })).toBeVisible();
  await hydrated(page.locator("form[data-step]"));
}

export async function fillWhat(
  page: Page,
  a: Pick<PlanAnswers, "category" | "title" | "description">,
) {
  await page
    .locator("#plan-categoryId")
    .getByRole("button", { name: a.category, exact: true })
    .click();
  await page.locator("#plan-title").fill(a.title);
  if (a.description) await page.locator("#plan-description").fill(a.description);
}

export async function fillWhen(
  page: Page,
  a: Pick<PlanAnswers, "city" | "startsAt" | "area" | "meetingPoint">,
) {
  await chooseCity(page.locator("#plan-cityId"), a.city);
  await page.locator("#plan-startsAt").fill(a.startsAt);
  await page.locator("#plan-areaName").fill(a.area);
  await page.locator("#plan-meetingPoint").fill(a.meetingPoint);
}

export async function fillSpots(
  page: Page,
  a: Pick<PlanAnswers, "capacity" | "costTotal" | "joinMode">,
) {
  if (a.capacity !== undefined) await page.locator("#plan-capacity").fill(String(a.capacity));
  if (a.costTotal !== undefined) {
    await page.getByLabel("Total cost (PKR)").fill(String(a.costTotal));
  }
  if (a.joinMode) await page.locator("label").filter({ hasText: a.joinMode }).first().click();
}

export async function chooseAudience(page: Page, audience: PlanAnswers["audience"]) {
  await page
    .locator("label")
    .filter({ has: page.locator(`input[name="audience"][value="${audience}"]`) })
    .click();
  await expect(page.locator(`input[name="audience"][value="${audience}"]`)).toBeChecked();
}

/** Walks the whole stepper and stops on the review step. */
export async function fillPlanToReview(page: Page, a: PlanAnswers) {
  await stepHeading(page, "what");
  await fillWhat(page, a);
  await next(page).click();
  await stepHeading(page, "when");
  await fillWhen(page, a);
  await next(page).click();
  await stepHeading(page, "spots");
  await fillSpots(page, a);
  await next(page).click();
  await stepHeading(page, "audience");
  await chooseAudience(page, a.audience);
  await next(page).click();
  await stepHeading(page, "review");
}

/** The id in the share sheet's "View plan" link (/p/<id>). */
export async function planIdFromShareSheet(page: Page): Promise<string> {
  const dialog = page.getByRole("dialog", { name: "Your plan is live" });
  await expect(dialog).toBeVisible();
  const href = await dialog
    .getByRole("link", { name: "View plan", exact: true })
    .getAttribute("href");
  const id = /^\/p\/([0-9a-f-]{36})$/.exec(href ?? "")?.[1];
  if (!id) throw new Error(`share sheet has no /p/<id> link: ${href}`);
  return id;
}

/** Removes the plans a spec created (members, requests and the private row go with them). */
export async function deletePlansTitled(...titles: string[]): Promise<void> {
  const admin = adminClient();
  for (const title of titles) {
    await admin.from("plans").delete().eq("title", title);
  }
}
