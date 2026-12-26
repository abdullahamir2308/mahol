/**
 * The e-mail with the sign-in code: plain, our name, no link, no image, no tracking. The words come from the
 * `codeEmail` namespace of the i18n catalogs (messages.generated.ts).
 */
import { CODE_EMAIL_MESSAGES } from "./messages.generated.ts";

export type Locale = "en" | "ur";

/** The sender people see. One spelling in every inbox, whatever the language. */
export const SENDER_NAME = "Mahol";

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** `code` must be digits only (the handler checks). */
export function renderCodeEmail(code: string, locale: Locale): RenderedEmail {
  const catalog = CODE_EMAIL_MESSAGES[locale];
  const fill = (text: string) => text.replaceAll("{brand}", catalog.brand).replaceAll("{code}", code);
  const subject = fill(catalog.codeEmail.subject);
  const intro = fill(catalog.codeEmail.intro);
  const expiry = fill(catalog.codeEmail.expiry);
  const ignore = fill(catalog.codeEmail.ignore);
  const dir = locale === "ur" ? "rtl" : "ltr";
  const paragraph = (text: string, style = "") =>
    `<p style="margin:0 0 16px;${style}">${escapeHtml(text)}</p>`;
  // Two groups are easier to read. The gap is wider spacing after a digit, so a copied code has no space in it.
  const gap = Math.ceil(code.length / 2) - 1;
  const groups = `${code.slice(0, gap)}<span style="letter-spacing:16px">${code[gap]}</span>${code.slice(gap + 1)}`;
  return {
    subject,
    text: [intro, code, expiry, ignore].join("\n\n") + "\n",
    // Colours: docs/design.md 2.2 (canvas, ink). The code is always left to right.
    html:
      `<!doctype html><html lang="${locale}" dir="${dir}"><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>` +
      `<body style="margin:0;padding:24px;background:#FBF6EE;color:#17141F;font-family:sans-serif;font-size:16px;line-height:1.7">` +
      paragraph(catalog.brand, "font-size:20px;font-weight:bold") +
      paragraph(intro) +
      `<p dir="ltr" style="margin:0 0 16px;font-size:32px;font-weight:bold;letter-spacing:4px;text-align:start"><bdi>${groups}</bdi></p>` +
      paragraph(expiry) +
      paragraph(ignore) +
      `</body></html>`,
  };
}
