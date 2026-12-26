import { describe, expect, it } from "vitest";
import {
  ADMIN_SECTIONS,
  ASSIGNABLE_ROLES,
  canAccessSection,
  canActOnAccount,
  canAssignRoles,
  homeSectionFor,
  isStaffRole,
  sectionsFor,
} from "./roles";

describe("canAccessSection", () => {
  it("lets nobody in who is not staff (including unknown values)", () => {
    for (const role of ["user", "", "superuser", null, undefined, 3]) {
      for (const section of ADMIN_SECTIONS) expect(canAccessSection(role, section)).toBe(false);
    }
  });

  it("gives moderators the moderation sections and nothing of the ambassador or settings tools", () => {
    expect(sectionsFor("moderator")).toEqual([
      "overview",
      "reports",
      "audit",
      "verifications",
      "users",
      "plans",
      "words",
    ]);
    expect(canAccessSection("moderator", "settings")).toBe(false);
    expect(canAccessSection("moderator", "ambassador")).toBe(false);
  });

  it("gives ambassadors the overview redirect and their tools only", () => {
    expect(sectionsFor("ambassador")).toEqual(["overview", "ambassador"]);
    expect(canAccessSection("ambassador", "reports")).toBe(false);
    expect(canAccessSection("ambassador", "verifications")).toBe(false);
  });

  it("gives admins everything", () => {
    expect(sectionsFor("admin")).toEqual([...ADMIN_SECTIONS]);
  });
});

describe("homeSectionFor", () => {
  it("sends ambassadors to their tools and everyone else to the overview", () => {
    expect(homeSectionFor("ambassador")).toBe("ambassador");
    expect(homeSectionFor("moderator")).toBe("overview");
    expect(homeSectionFor("admin")).toBe("overview");
  });
});

describe("roles and accounts", () => {
  it("recognises staff roles", () => {
    expect(isStaffRole("ambassador")).toBe(true);
    expect(isStaffRole("user")).toBe(false);
    expect(isStaffRole(undefined)).toBe(false);
  });

  it("only admins assign roles, and never the admin role", () => {
    expect(canAssignRoles("admin")).toBe(true);
    expect(canAssignRoles("moderator")).toBe(false);
    expect(canAssignRoles("ambassador")).toBe(false);
    expect([...ASSIGNABLE_ROLES]).toEqual(["user", "ambassador", "moderator"]);
  });

  it("moderators act on ordinary accounts and ambassadors, admins on anyone", () => {
    expect(canActOnAccount("moderator", "user")).toBe(true);
    expect(canActOnAccount("moderator", "ambassador")).toBe(true);
    expect(canActOnAccount("moderator", "moderator")).toBe(false);
    expect(canActOnAccount("moderator", "admin")).toBe(false);
    expect(canActOnAccount("admin", "moderator")).toBe(true);
    expect(canActOnAccount("ambassador", "user")).toBe(false);
    expect(canActOnAccount("user", "user")).toBe(false);
  });
});
