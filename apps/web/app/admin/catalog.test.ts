import {
  ACCOUNT_STATUSES,
  PLAN_ERROR_CODES,
  PLAN_STATUS_FILTERS,
  RATE_LIMIT_NAMES,
  REPORT_ACTIONS,
  REPORT_STATUS_FILTERS,
  REPORT_TARGET_TYPES,
  USER_ROLES,
  ASSIGNABLE_ROLES,
  ADMIN_SECTIONS,
  SLA_HOURS,
  type BulkParseError,
} from "@mahol/core";
import { loadMessages } from "@mahol/i18n/messages";
import { describe, expect, it } from "vitest";
import { ADMIN_ERROR_KEYS } from "@/lib/admin/errors";
import { AUDIT_GROUPS } from "@/lib/admin/constants";

/**
 * Every code the admin code can show has a sentence in both catalogs. TypeScript checks the keys written
 * in the source; these checks cover the ones built from a code at run time (`t(`errors.${key}`)`).
 */
const BULK_ONLY_CODES = [
  "invalid_row",
  "host_required",
  "host_invalid",
  "host_not_found",
  "city_unknown",
  "category_unknown",
  "duplicate_in_file",
];
const PARSE_ERRORS: BulkParseError[] = [
  "empty",
  "too_large",
  "unterminated_quote",
  "no_rows",
  "too_many_rows",
  "field_too_long",
  "duplicate_column",
  "missing_columns",
];
const REPORT_REASONS = [
  "harassment",
  "spam",
  "inappropriate",
  "dating_or_solicitation",
  "safety",
  "fake_profile",
  "other",
  "keyword_filter",
];

describe.each(["en", "ur"] as const)("admin catalog (%s)", (locale) => {
  it("has a sentence for every code the console can show", async () => {
    const { admin } = await loadMessages(locale);
    const has = (group: Record<string, unknown>, keys: readonly string[], where: string) => {
      for (const key of keys) {
        expect(typeof group[key], `${locale}: ${where}.${key}`).toBe("string");
        expect(
          (group[key] as string).trim().length,
          `${locale}: ${where}.${key} is empty`,
        ).toBeGreaterThan(0);
      }
    };
    has(admin.errors, [...ADMIN_ERROR_KEYS, "invalid", "network"], "errors");
    has(admin.planErrors, PLAN_ERROR_CODES, "planErrors");
    has(admin.ambassador.bulk.errors, BULK_ONLY_CODES, "ambassador.bulk.errors");
    has(admin.ambassador.bulk.parseErrors, PARSE_ERRORS, "ambassador.bulk.parseErrors");
    has(admin.nav, ADMIN_SECTIONS, "nav");
    has(admin.roles, USER_ROLES, "roles");
    has(admin.statuses, ACCOUNT_STATUSES, "statuses");
    has(admin.planStatus, PLAN_STATUS_FILTERS, "planStatus");
    has(admin.targetTypes, REPORT_TARGET_TYPES, "targetTypes");
    has(admin.reports.actions, REPORT_ACTIONS, "reports.actions");
    has(admin.reports.actionHints, REPORT_ACTIONS, "reports.actionHints");
    has(admin.reports.tabs, REPORT_STATUS_FILTERS, "reports.tabs");
    has(admin.reports.empty, REPORT_STATUS_FILTERS, "reports.empty");
    has(admin.reports.reasons, REPORT_REASONS, "reports.reasons");
    has(admin.audit.groups, AUDIT_GROUPS, "audit.groups");
    has(admin.settings.rateLimits.names, RATE_LIMIT_NAMES, "settings.rateLimits.names");
    has(admin.sla, ["ok", "due_soon", "breached", "met", "missed"], "sla");
    has(admin.ambassador.create.join, ["open", "approval"], "ambassador.create.join");
    has(
      admin.ambassador.create.skills,
      ["any", "beginner", "intermediate", "advanced"],
      "ambassador.create.skills",
    );
    has(admin.verifications.tabs, ["pending", "approved", "rejected"], "verifications.tabs");
    has(admin.verifications.empty, ["pending", "approved", "rejected"], "verifications.empty");
    has(
      admin.settings.rateLimits.windows,
      ["minute", "hour", "day"],
      "settings.rateLimits.windows",
    );
    expect(ASSIGNABLE_ROLES.every((role) => typeof admin.roles[role] === "string")).toBe(true);
  });

  it("states the 24-hour target the code computes", async () => {
    const { admin } = await loadMessages(locale);
    expect(SLA_HOURS).toBe(24);
    expect(admin.overview.slaTitle).toContain("24");
  });
});
