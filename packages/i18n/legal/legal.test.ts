import { describe, expect, it } from "vitest";
import { CONTACT_ADDRESS, LEGAL_SLUGS, legalSet, type LegalDocument, type LegalSet } from "./index";

const SETS = { en: legalSet("en"), ur: legalSet("ur") } as const;
const LOCALES = ["en", "ur"] as const;
const ARABIC_SCRIPT = /[\u0600-\u06FF]/;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;

function strings(set: LegalSet): string[] {
  const out = Object.values(set.chrome) as string[];
  for (const doc of Object.values(set.documents)) {
    out.push(doc.title, doc.summary);
    for (const section of doc.sections) {
      out.push(section.heading, section.covers);
      for (const block of section.body ?? []) {
        if (typeof block === "string") out.push(block);
        else out.push(...block);
      }
    }
  }
  return out;
}

describe("legal document sets", () => {
  it("has terms, privacy and guidelines in en and ur, with the same sections in the same order", () => {
    for (const slug of LEGAL_SLUGS) {
      const ids = (doc: LegalDocument) => doc.sections.map((s) => s.id);
      expect(ids(SETS.ur.documents[slug])).toEqual(ids(SETS.en.documents[slug]));
      expect(SETS.en.documents[slug].sections.length).toBeGreaterThan(5);
    }
  });

  it("gives every section an unambiguous anchor, a heading and a coverage line", () => {
    for (const locale of LOCALES) {
      for (const slug of LEGAL_SLUGS) {
        const { title, summary, sections } = SETS[locale].documents[slug];
        expect(title.trim(), `${locale}/${slug} title`).not.toBe("");
        expect(summary.trim(), `${locale}/${slug} summary`).not.toBe("");
        const ids = sections.map((s) => s.id);
        expect(new Set(ids).size, `${locale}/${slug} ids are unique`).toBe(ids.length);
        for (const section of sections) {
          expect(section.id).toMatch(/^[a-z]+(-[a-z]+)*$/);
          expect(section.heading.trim(), `${locale}/${slug}#${section.id}`).not.toBe("");
          expect(section.covers.trim(), `${locale}/${slug}#${section.id}`).not.toBe("");
        }
      }
    }
  });

  it("ends every document with a contact section (it shows the contact line)", () => {
    for (const locale of LOCALES) {
      for (const slug of LEGAL_SLUGS) {
        expect(SETS[locale].documents[slug].sections.at(-1)?.id).toBe("contact");
      }
    }
  });

  it("writes the Urdu set in Urdu script", () => {
    const { chrome, documents } = SETS.ur;
    expect(chrome.draftTitle).toMatch(ARABIC_SCRIPT);
    for (const slug of LEGAL_SLUGS) {
      expect(documents[slug].title).toMatch(ARABIC_SCRIPT);
      for (const section of documents[slug].sections) {
        expect(section.heading, `ur/${slug}#${section.id}`).toMatch(ARABIC_SCRIPT);
        expect(section.covers, `ur/${slug}#${section.id}`).toMatch(ARABIC_SCRIPT);
      }
    }
  });

  it("has the draft banner title in both languages", () => {
    expect(SETS.en.chrome.draftTitle).toBe("Draft, not yet reviewed");
    expect(SETS.ur.chrome.draftTitle).toMatch(ARABIC_SCRIPT);
    expect(SETS.ur.chrome.draftBody).toMatch(ARABIC_SCRIPT);
  });

  it("never lets a set drop its draft banner without the reviewed text", () => {
    for (const locale of LOCALES) {
      const set = SETS[locale];
      if (!set.draft) {
        for (const slug of LEGAL_SLUGS) {
          for (const section of set.documents[slug].sections) {
            expect(
              section.body?.length,
              `${locale}/${slug}#${section.id} needs text`,
            ).toBeGreaterThan(0);
          }
        }
      }
    }
  });
});

describe("contact address", () => {
  it("is a placeholder until one is confirmed: no email address is written anywhere", () => {
    for (const locale of LOCALES) {
      for (const text of strings(SETS[locale])) expect(text).not.toMatch(EMAIL);
      expect(SETS[locale].chrome.contactPlaceholder.trim()).toMatch(/^\[.+\]$/);
    }
  });

  it("is null until one is confirmed, then one plain address", () => {
    if (CONTACT_ADDRESS !== null) expect(CONTACT_ADDRESS).toMatch(EMAIL);
  });
});
