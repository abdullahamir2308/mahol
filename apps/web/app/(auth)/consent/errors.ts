/** Codes the consent screen can show (`consent.errors.<code>` in the catalogs). */
export const CONSENT_ERROR_CODES = [
  "terms_required",
  "terms_outdated",
  "save_failed",
  "network",
] as const;

export type ConsentErrorCode = (typeof CONSENT_ERROR_CODES)[number];
