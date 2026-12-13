import { dirOf, type Locale } from "@mahol/i18n";
import { createElement, Fragment, type ReactNode } from "react";

/**
 * A person's name inside a translated sentence (QA defect D-10).
 *
 * Names are not translated, so a Latin name ("Fahad F.") often sits inside Urdu (right-to-left) text.
 * A left-to-right run inside right-to-left text lets its trailing punctuation take the paragraph
 * direction, and the full stop is drawn before the name. Isolating the name keeps it a self-contained
 * run: its own direction (from its first strong character) and nothing leaks out.
 *
 *   - Visible text: `withBdiName()` wraps the name in `<bdi>`.
 *   - Strings that cannot hold markup (aria-label, toast titles): `isolateName()` adds the Unicode
 *     first-strong isolate (FSI ... PDI), which is what `<bdi>` does in the browser. Only in right-to-left
 *     locales: in left-to-right text it changes nothing visible, and the extra characters would end up in
 *     accessible names and on-screen text that tests and search match.
 */

/** A character no name or catalog string contains; marks where the name goes while the message is formatted. */
const MARK = String.fromCodePoint(0xe000);

/**
 * Formats a catalog message with the name wrapped in `<bdi>`.
 *
 * `format` receives the text to put where `{name}` is and returns the translated string:
 * `withBdiName((n) => t("planCard.hostedBy", { name: n }), name)`. The catalog stays plain text.
 */
export function withBdiName(format: (name: string) => string, name: string): ReactNode {
  if (!name) return format("");
  const parts = format(MARK).split(MARK);
  if (parts.length < 2) return parts[0];
  const nodes: ReactNode[] = [];
  parts.forEach((part, index) => {
    if (index > 0) nodes.push(createElement("bdi", null, name));
    if (part) nodes.push(part);
  });
  return createElement(Fragment, null, ...nodes);
}

/** First strong isolate (U+2068) and pop directional isolate (U+2069). */
const FSI = String.fromCodePoint(0x2068);
const PDI = String.fromCodePoint(0x2069);

/** The name, isolated in right-to-left locales, for a string that cannot contain markup (`aria-label`, toast titles). */
export function isolateName(name: string, locale: Locale): string {
  return name && dirOf(locale) === "rtl" ? `${FSI}${name}${PDI}` : name;
}
