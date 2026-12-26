/** Signed URLs for verification files live five minutes at most (docs/00-overview.md §3.5), made when a request is opened. */
export const SIGNED_URL_TTL_SECONDS = 300;
export const VERIFICATION_BUCKET = "host-verifications";

export const REPORTS_PAGE_SIZE = 50;
export const AUDIT_PAGE_SIZE = 50;
export const SEARCH_LIMIT = 50;

/** Audit actions are `<group>.<verb>`; these are the groups the viewer can filter by. */
export const AUDIT_GROUPS = [
  "report",
  "verification",
  "user",
  "message",
  "plan",
  "settings",
  "cities",
  "categories",
  "app_settings",
  "profiles",
  "email_invite",
  "email_block",
  "phone_block",
  "moderation_terms",
] as const;
export type AuditGroup = (typeof AUDIT_GROUPS)[number];
