/**
 * Shapes of the legal document sets (terms, privacy policy, community guidelines). One set per
 * language lives in `legal/<locale>/`. Reviewed text is a file swap: fill `body` in each section and
 * set `draft` to false in that language's `index.ts` (that one flag removes the "Draft" banner and
 * `noindex`). docs/phases/phase-2.5.md, G2.
 */

export const LEGAL_SLUGS = ["terms", "privacy", "guidelines"] as const;
export type LegalSlug = (typeof LEGAL_SLUGS)[number];

/** One paragraph (a string) or one bullet list (an array of strings). */
export type LegalBlock = string | readonly string[];

export interface LegalSection {
  /** Anchor and stable key, the same in every language ("contact" shows the contact line). */
  id: string;
  heading: string;
  /** Draft only: one line on what the section must cover. Shown while `body` is missing. */
  covers: string;
  /** The reviewed text. Required for every section once the set is no longer a draft. */
  body?: readonly LegalBlock[];
}

export interface LegalDocument {
  title: string;
  /** One line under the title. */
  summary: string;
  sections: readonly LegalSection[];
}

/** Page chrome that is not part of the document text. */
export interface LegalChrome {
  draftTitle: string;
  draftBody: string;
  /** Label before a section's one-line description while it is a draft. */
  covers: string;
  contactLabel: string;
  /** Marked placeholder shown until the contact address is confirmed (see `CONTACT_ADDRESS`). */
  contactPlaceholder: string;
  /** Accessible name of the list of the other legal pages. */
  otherPages: string;
}

export interface LegalSet {
  /**
   * True until a co-founder or lawyer has reviewed the text of this language. While true the pages
   * show the draft banner and are `noindex`.
   */
  draft: boolean;
  chrome: LegalChrome;
  documents: Record<LegalSlug, LegalDocument>;
}
