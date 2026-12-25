import { CONTACT_ADDRESS, legalSet, type LegalBlock, type LegalSlug } from "@mahol/i18n/legal";
import type { Locale } from "@mahol/i18n";
import { getLocale } from "next-intl/server";
import { FileText } from "lucide-react";

function Block({ block }: { block: LegalBlock }) {
  if (typeof block === "string") return <p className="text-body">{block}</p>;
  return (
    <ul className="flex list-disc flex-col gap-1 ps-6 text-body">
      {block.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

/**
 * One legal document, from `packages/i18n/legal/<locale>/`. While that language's set is a draft the
 * page shows the "Draft, not yet reviewed" banner and each section shows what it must cover; once the
 * reviewed text is in (`body`) it shows the text instead. Static content: no data, no client script.
 */
export async function LegalDocumentView({ slug }: { slug: LegalSlug }) {
  const set = legalSet((await getLocale()) as Locale);
  const { chrome } = set;
  const doc = set.documents[slug];
  return (
    <article className="flex flex-col gap-8" data-testid={`legal-${slug}`}>
      {set.draft ? (
        <div
          role="note"
          aria-labelledby="legal-draft-title"
          data-testid="legal-draft-banner"
          className="flex items-start gap-3 rounded-tile bg-accent-tint p-4 text-accent-text"
        >
          <FileText aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <div className="flex flex-col gap-1">
            <p id="legal-draft-title" className="text-heading">
              {chrome.draftTitle}
            </p>
            <p className="text-meta font-medium">{chrome.draftBody}</p>
          </div>
        </div>
      ) : null}

      <header className="flex flex-col gap-2">
        <h1 className="text-title text-balance">{doc.title}</h1>
        <p className="text-body text-muted">{doc.summary}</p>
      </header>

      {doc.sections.map((section) => (
        <section
          key={section.id}
          id={section.id}
          aria-labelledby={`${section.id}-title`}
          className="flex scroll-mt-4 flex-col gap-2"
        >
          <h2 id={`${section.id}-title`} className="text-heading">
            {section.heading}
          </h2>
          {section.body ? (
            section.body.map((block, i) => <Block key={i} block={block} />)
          ) : (
            <p className="text-body text-muted" data-testid="legal-covers">
              <span className="font-medium text-ink">{chrome.covers}</span> {section.covers}
            </p>
          )}
          {section.id === "contact" ? (
            <p className="text-body" data-testid="legal-contact">
              <span className="font-medium">{chrome.contactLabel}:</span>{" "}
              {CONTACT_ADDRESS ? (
                <a href={`mailto:${CONTACT_ADDRESS}`} className="underline underline-offset-4">
                  <bdi dir="ltr">{CONTACT_ADDRESS}</bdi>
                </a>
              ) : (
                <span
                  data-testid="contact-placeholder"
                  className="rounded-input border border-dashed border-accent-text bg-accent-tint px-2 py-0.5 text-accent-text"
                >
                  {chrome.contactPlaceholder}
                </span>
              )}
            </p>
          ) : null}
        </section>
      ))}
    </article>
  );
}
