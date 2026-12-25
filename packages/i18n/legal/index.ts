import type { Locale } from "../src/index";
import { en } from "./en";
import { ur } from "./ur";
import type { LegalSet } from "./types";

export * from "./types";

/**
 * The contact address for appeals, privacy and legal questions. Not decided yet (docs/phases/phase-2.5.md
 * 5A.2, decision 7): while it is null the pages show a marked placeholder. Never put a made-up or
 * personal address here; set it to the one shared mailbox once it exists.
 */
export const CONTACT_ADDRESS: string | null = null;

/**
 * The version of the text compiled into this build, as published in the database
 * (`private.publish_legal_version`). The web app records an acceptance only when the two match. Change
 * it together with the text, and deploy the web before publishing (docs/runbooks/deploy.md, "Terms").
 */
export const LEGAL_TEXT_VERSION = "draft-1";

const SETS: Record<Locale, LegalSet> = { en, ur };

/** The legal documents for a language. */
export function legalSet(locale: Locale): LegalSet {
  return SETS[locale];
}
