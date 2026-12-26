/**
 * Helpers for the W2.6 admin console specs. Everything a person would not do by hand (making staff
 * accounts, filing reports, uploading verification photos, cleaning up) goes through the local admin
 * client. The console itself is always driven through the real UI.
 */
import { expect, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import {
  createFreshUser,
  deleteFreshUser,
  findUserIdByPhone,
  type FreshUser,
} from "../fixtures/auth";
import { adminClient } from "../fixtures/supabase";

export type StaffRole = "moderator" | "ambassador" | "admin";

/**
 * A fresh, onboarded account with a name, optionally promoted to a staff role (set through the service
 * role). Onboarded, because the proxy sends everyone else to /onboarding first.
 */
export async function createPerson(
  firstName: string,
  role: StaffRole | "user" = "user",
): Promise<FreshUser> {
  const user = await createFreshUser();
  const admin = adminClient();
  const { data: city } = await admin
    .from("cities")
    .select("id")
    .eq("is_live", true)
    .order("slug")
    .limit(1)
    .single();
  const { error } = await admin
    .from("profiles")
    .update({
      first_name: firstName,
      last_initial: "T",
      gender: "male",
      is_18_confirmed: true,
      city_id: city?.id ?? null,
      role,
    })
    .eq("id", user.id);
  if (error) {
    await deleteFreshUser(user);
    throw error;
  }
  return user;
}

export async function removePeople(...people: (FreshUser | undefined)[]): Promise<void> {
  for (const person of people) await deleteFreshUser(person);
}

export async function insertReport(input: {
  reporterId: string | null;
  targetType: "user" | "plan" | "message";
  targetId: string;
  reason?: string;
  details?: string;
  /** Hours ago the report was filed. */
  ageHours?: number;
}): Promise<string> {
  const createdAt = new Date(Date.now() - (input.ageHours ?? 0) * 3_600_000).toISOString();
  const { data, error } = await adminClient()
    .from("reports")
    .insert({
      reporter_id: input.reporterId,
      target_type: input.targetType,
      target_id: input.targetId,
      reason: input.reason ?? "harassment",
      details: input.details ?? null,
      created_at: createdAt,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

export async function deleteReports(...ids: string[]): Promise<void> {
  if (ids.length > 0) await adminClient().from("reports").delete().in("id", ids);
}

export async function auditRows(action: string, targetId: string) {
  const { data, error } = await adminClient()
    .from("audit_log")
    .select("id, actor_id, action, target_type, target_id, metadata")
    .eq("action", action)
    .eq("target_id", targetId);
  if (error) throw error;
  return data;
}

// A 1x1 JPEG (the verification bucket takes JPEG or WebP only).
const TINY_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  "base64",
);

/** A pending host verification with three photos in the private bucket. Returns its id and file paths. */
export async function insertVerification(userId: string): Promise<{ id: string; paths: string[] }> {
  const admin = adminClient();
  const token = () => randomBytes(8).toString("hex");
  const paths = [
    `${userId}/${token()}-front.jpg`,
    `${userId}/${token()}-back.jpg`,
    `${userId}/${token()}-selfie.jpg`,
  ];
  for (const path of paths) {
    const { error } = await admin.storage
      .from("host-verifications")
      .upload(path, TINY_JPEG, { contentType: "image/jpeg" });
    if (error) throw error;
  }
  const { data, error } = await admin
    .from("host_verifications")
    .insert({
      user_id: userId,
      cnic_front_path: paths[0]!,
      cnic_back_path: paths[1]!,
      selfie_path: paths[2]!,
    })
    .select("id")
    .single();
  if (error) throw error;
  return { id: data.id, paths };
}

export async function removeVerificationFiles(paths: string[]): Promise<void> {
  if (paths.length > 0) await adminClient().storage.from("host-verifications").remove(paths);
}

/** "YYYY-MM-DD HH:mm" (Pakistan time) of the Sunday of the weekend the checklist counts, late evening. */
export function weekendSlot(hour = 23, minute = 0): string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Karachi", weekday: "short" });
  const today = new Date();
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(weekday.format(today));
  // Days until the Sunday of the current/coming weekend (0 on Sunday itself).
  const toSunday = (7 - dow) % 7;
  const sunday = new Date(today.getTime() + toSunday * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${fmt.format(sunday)} ${pad(hour)}:${pad(minute)}`;
}

/** The first focus city (the ambassador screens only show those) and the live category the specs create plans in (slug and database id). */
export async function liveCityAndCategory(): Promise<{
  city: { id: string; slug: string; name: string };
  category: { id: string; slug: string; name: string };
}> {
  const admin = adminClient();
  const [cities, categories] = await Promise.all([
    admin
      .from("cities")
      .select("id, slug, name_en")
      .eq("is_live", true)
      .eq("is_focus", true)
      .order("slug")
      .limit(1),
    admin
      .from("categories")
      .select("id, slug, name_en")
      .eq("is_live", true)
      .neq("slug", "womens-circles")
      .order("sort")
      .limit(1),
  ]);
  const city = cities.data?.[0];
  const category = categories.data?.[0];
  if (!city || !category) throw new Error("The seed needs an open focus city and category");
  return {
    city: { id: city.id, slug: city.slug, name: city.name_en },
    category: { id: category.id, slug: category.slug, name: category.name_en },
  };
}

export async function deletePlansByTitle(prefix: string): Promise<void> {
  await adminClient().from("plans").delete().like("title", `${prefix}%`);
}

/** First name and id of a seeded verified host (phone 9230000000NN). */
export async function seededHost(
  index: 4 | 5,
): Promise<{ id: string; firstName: string; phone: string }> {
  const phone = `92300000000${index}`;
  const admin = adminClient();
  // Pages through every user: a long-lived stack holds more than one page of accounts.
  const id = await findUserIdByPhone(phone);
  if (!id) throw new Error(`Seeded user ${index} not found`);
  const { data: profile } = await admin.from("profiles").select("first_name").eq("id", id).single();
  return { id, firstName: profile?.first_name ?? "", phone: `+${phone}` };
}

/** 404 pages answer with this status; the Next.js default page says so in the body too. */
export async function expectNotFound(page: Page, path: string): Promise<void> {
  const response = await page.goto(path);
  expect(response?.status(), `${path} should answer 404`).toBe(404);
}

export const unique = (prefix: string) =>
  `${prefix} ${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
