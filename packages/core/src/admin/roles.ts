/**
 * Who may open which part of the admin console (docs/phases/phase-2.md W2.6). Pure and safe on the
 * client, but never the real gate: every page, server action and database function checks the
 * caller's role again (the RPCs and RLS are the source of truth).
 */

/** The database's `user_role` enum. */
export const USER_ROLES = ["user", "ambassador", "moderator", "admin"] as const;
export type UserRoleName = (typeof USER_ROLES)[number];

/** Roles that can see anything under /admin. */
export const STAFF_ROLES = ["ambassador", "moderator", "admin"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const ADMIN_SECTIONS = [
  "overview",
  "reports",
  "audit",
  "verifications",
  "users",
  "invites",
  "plans",
  "words",
  "settings",
  "ambassador",
] as const;
export type AdminSection = (typeof ADMIN_SECTIONS)[number];

const ACCESS: Record<AdminSection, readonly UserRoleName[]> = {
  // The landing page: moderators and admins get the SLA dashboard, ambassadors are sent to their tools.
  overview: ["ambassador", "moderator", "admin"],
  reports: ["moderator", "admin"],
  audit: ["moderator", "admin"],
  verifications: ["moderator", "admin"],
  users: ["moderator", "admin"],
  // Who may join by e-mail while sign-up is by invite.
  invites: ["admin"],
  plans: ["moderator", "admin"],
  // The words the chat filter flags.
  words: ["moderator", "admin"],
  // Cities and categories (admin-only RLS), rate limits and role assignment.
  settings: ["admin"],
  // Create a plan on behalf of a host, bulk CSV, seed-weekend checklist.
  ambassador: ["ambassador", "admin"],
};

export function isStaffRole(role: unknown): role is StaffRole {
  return typeof role === "string" && (STAFF_ROLES as readonly string[]).includes(role);
}

/** True when this role may open the section. Unknown roles and plain users never may. */
export function canAccessSection(role: unknown, section: AdminSection): boolean {
  return typeof role === "string" && (ACCESS[section] as readonly string[]).includes(role);
}

/** The sections a role sees in the navigation, in display order. */
export function sectionsFor(role: unknown): AdminSection[] {
  return ADMIN_SECTIONS.filter((section) => canAccessSection(role, section));
}

/** Where a role starts: moderators and admins on the overview, ambassadors on their tools. */
export function homeSectionFor(role: unknown): AdminSection {
  return role === "ambassador" ? "ambassador" : "overview";
}

/**
 * Roles an admin may hand out in the console. `admin` is not on the list on purpose: a new admin is
 * created from the database, never by a click. Only admins assign roles (the database says the same).
 */
export const ASSIGNABLE_ROLES = ["user", "ambassador", "moderator"] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export function canAssignRoles(actorRole: unknown): boolean {
  return actorRole === "admin";
}

/** Moderators act on ordinary accounts; staff accounts need an admin (the database enforces it too). */
export function canActOnAccount(actorRole: unknown, targetRole: unknown): boolean {
  if (actorRole === "admin") return true;
  if (actorRole === "moderator") return targetRole === "user" || targetRole === "ambassador";
  return false;
}
