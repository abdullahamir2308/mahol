import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type Locale = "en" | "ur";
export type Text = (path: string, values?: Record<string, string>) => string;

/** The real catalog texts, so the same steps run in both languages. */
export function texts(locale: Locale): Text {
  const file = resolve(
    dirname(fileURLToPath(import.meta.url)),
    `../../packages/i18n/messages/${locale}.json`,
  );
  const messages = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  return (path, values = {}) => {
    const text = path
      .split(".")
      .reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], messages) as string;
    return Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), text);
  };
}
