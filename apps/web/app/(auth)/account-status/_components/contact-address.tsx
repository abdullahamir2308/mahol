import { Fragment } from "react";
import type { ContactInfo } from "../_lib/contact";

/**
 * The contact address as a mailto link, or the marked placeholder while it is unknown (never an
 * invented address). Pure markup, so it works in server and client components.
 */
export function ContactAddress({ address, placeholder }: ContactInfo) {
  if (address) {
    return (
      <a href={`mailto:${address}`} className="underline underline-offset-4">
        <bdi dir="ltr">{address}</bdi>
      </a>
    );
  }
  return (
    <span
      data-testid="contact-placeholder"
      className="rounded-input border border-dashed border-accent-text bg-accent-tint px-2 py-0.5 text-accent-text"
    >
      {placeholder}
    </span>
  );
}

/**
 * Stands in for `{contact}` while a catalog message is formatted: next-intl only takes text for plain
 * arguments, so the sentence is formatted with this marker and `ContactText` swaps in the element.
 * The wording in the catalogs stays exactly what was approved ("... write to {contact}.").
 */
export const CONTACT_MARKER = "\uE000contact\uE000";

/** A formatted sentence with the contact element where `{contact}` was (see `CONTACT_MARKER`). */
export function ContactText({ text, contact }: { text: string; contact: ContactInfo }) {
  const parts = text.split(CONTACT_MARKER);
  return (
    <>
      {parts.map((part, i) => (
        // The marker splits a sentence at fixed places: position is the only identity a part has.
        <Fragment key={i}>
          {part}
          {i < parts.length - 1 ? <ContactAddress {...contact} /> : null}
        </Fragment>
      ))}
    </>
  );
}
