import { currentPath, getMyProfile, getSessionUser, type MyProfile } from "@/lib/auth";
import { signInPath } from "@/lib/auth-paths";
import { enforceAccountGate } from "@/lib/auth-profile-enforce";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { canAccessSection, isStaffRole, type AdminSection, type StaffRole } from "@mahol/core";
import type { MaholClient } from "@mahol/db";
import type { User } from "@supabase/supabase-js";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";

/**
 * Server-side access to the admin console (W2.6). Everything under /admin goes through here, and the
 * answer comes from the database (the signed-in user's own `profiles` row), never from the request. The
 * database functions and RLS policies check the role again on every call: this layer decides what to
 * show and answers 404 (not 403) so the console does not announce itself to people who are not staff.
 * Someone who is not signed in at all (never was, or the session expired) is sent to sign in and back here
 * instead: that tells them nothing about the console and is what a returning staff member needs.
 */

export interface AdminContext {
  user: User;
  profile: MyProfile;
  role: StaffRole;
  /** Acts as the signed-in user (publishable key). RLS and the RPC role checks apply. */
  client: MaholClient;
}

/** The signed-in, active staff member, or null (logged out, not staff, suspended, deleted). Cached per request. */
export const getAdminContext = cache(async (): Promise<AdminContext | null> => {
  const user = await getSessionUser();
  if (!user) return null;
  const profile = await getMyProfile();
  if (!profile || profile.status !== "active" || profile.deleted_at !== null) return null;
  if (!isStaffRole(profile.role)) return null;
  const client: MaholClient = await createSupabaseServerClient();
  return { user, profile, role: profile.role, client };
});

/**
 * For layouts and pages: the signed-in, active staff member. No session: redirect to sign-in with the
 * page they asked for as `next`. A session that is not staff (or is suspended): 404.
 */
export async function requireStaff(): Promise<AdminContext> {
  const ctx = await getAdminContext();
  if (ctx) return ctx;
  if (!(await getSessionUser())) redirect(signInPath((await currentPath()) ?? "/admin"));
  notFound();
}

/** For pages: the staff member who may open this section; signed out goes to sign-in, anyone else a 404. */
export async function requireAdminSection(section: AdminSection): Promise<AdminContext> {
  const ctx = await requireStaff();
  if (!canAccessSection(ctx.role, section)) notFound();
  return ctx;
}

export type AdminActor =
  { ok: true; ctx: AdminContext } | { ok: false; code: "not_authenticated" | "forbidden" };

/** For server actions, which answer with a result instead of a 404. */
export async function getAdminActor(section: AdminSection): Promise<AdminActor> {
  const user = await getSessionUser();
  if (!user) return { ok: false, code: "not_authenticated" };
  const ctx = await getAdminContext();
  if (!ctx || !canAccessSection(ctx.role, section)) return { ok: false, code: "forbidden" };
  await enforceAccountGate();
  return { ok: true, ctx };
}
