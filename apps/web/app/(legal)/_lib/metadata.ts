import type { Locale } from "@mahol/i18n";
import { legalSet, type LegalSlug } from "@mahol/i18n/legal";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";

/** Title and description of a legal page; a draft set (not yet reviewed) is kept out of search results. */
export async function legalMetadata(slug: LegalSlug): Promise<Metadata> {
  const set = legalSet((await getLocale()) as Locale);
  const doc = set.documents[slug];
  return {
    title: doc.title,
    description: doc.summary,
    robots: set.draft ? { index: false, follow: false } : undefined,
  };
}
