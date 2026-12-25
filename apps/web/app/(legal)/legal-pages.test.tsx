import type { LegalDocument, LegalSet } from "@mahol/i18n/legal";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ locale: "en", override: null as unknown }));

vi.mock("next-intl/server", () => ({ getLocale: async () => state.locale }));
vi.mock("@mahol/i18n/legal", async (importOriginal) => {
  const real = await importOriginal<{ legalSet(locale: "en" | "ur"): LegalSet }>();
  return {
    ...real,
    legalSet: (locale: "en" | "ur") => (state.override as LegalSet | null) ?? real.legalSet(locale),
  };
});

import { legalSet } from "@mahol/i18n/legal";
import { LegalDocumentView } from "./_components/legal-document";
import { legalMetadata } from "./_lib/metadata";

/** The English set with the text filled in and the flag off: what a reviewed file swap looks like. */
function reviewed(): LegalSet {
  const base = legalSet("en");
  const withText = (doc: LegalDocument): LegalDocument => ({
    ...doc,
    sections: doc.sections.map((section) => ({
      ...section,
      body: [`Reviewed paragraph of ${section.id}.`, ["first point", "second point"]],
    })),
  });
  const { terms, privacy, guidelines } = base.documents;
  return {
    ...base,
    draft: false,
    documents: {
      terms: withText(terms),
      privacy: withText(privacy),
      guidelines: withText(guidelines),
    },
  };
}

const html = async (slug: "terms" | "privacy" | "guidelines") =>
  renderToStaticMarkup(await LegalDocumentView({ slug }));

beforeEach(() => {
  state.locale = "en";
  state.override = null;
});

describe("a draft set (the placeholder text)", () => {
  it("shows the draft banner, what each section must cover and a marked contact placeholder", async () => {
    const markup = await html("terms");
    expect(markup).toContain('data-testid="legal-draft-banner"');
    expect(markup).toContain("Draft, not yet reviewed");
    expect(markup).toContain("This section will cover:");
    expect(markup).toContain('data-testid="contact-placeholder"');
    expect(markup).toContain("[Contact address to be added]");
    expect(markup).not.toMatch(/mailto:/);
  });

  it("is kept out of search results", async () => {
    for (const slug of ["terms", "privacy", "guidelines"] as const) {
      expect((await legalMetadata(slug)).robots).toEqual({ index: false, follow: false });
    }
  });

  it("does the same in Urdu, from the Urdu files", async () => {
    state.locale = "ur";
    const markup = await html("privacy");
    expect(markup).toContain("مسودہ، ابھی نظرِ ثانی نہیں ہوئی");
    expect(markup).toContain(legalSet("ur").documents.privacy.title);
    expect((await legalMetadata("privacy")).robots).toEqual({ index: false, follow: false });
  });
});

describe("a reviewed set: one flag and the text, nothing else", () => {
  beforeEach(() => {
    state.override = reviewed();
  });

  it("drops the banner and the coverage lines, and shows the reviewed text", async () => {
    const markup = await html("terms");
    expect(markup).not.toContain("legal-draft-banner");
    expect(markup).not.toContain("Draft, not yet reviewed");
    expect(markup).not.toContain("legal-covers");
    expect(markup).toContain("Reviewed paragraph of who-can-use.");
    expect(markup).toContain("first point");
    expect(markup).toContain("<ul");
    // The contact line stays, until a real address is set.
    expect(markup).toContain('data-testid="legal-contact"');
  });

  it("no longer asks search engines to stay away", async () => {
    expect((await legalMetadata("terms")).robots).toBeUndefined();
  });
});
