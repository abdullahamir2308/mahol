import type { Locale } from "@mahol/i18n";
import { CONTACT_ADDRESS, legalSet } from "@mahol/i18n/legal";

/** The contact line for appeals and help: the real address once it exists, else a marked placeholder. */
export interface ContactInfo {
  address: string | null;
  /** Shown while there is no address (Phase 2.5, decision 7: Abdullah hasn't named the mailbox yet). */
  placeholder: string;
}

/** Same source as the legal pages (`packages/i18n/legal`): set the address once, it changes everywhere. */
export function contactInfo(locale: Locale): ContactInfo {
  return { address: CONTACT_ADDRESS, placeholder: legalSet(locale).chrome.contactPlaceholder };
}
