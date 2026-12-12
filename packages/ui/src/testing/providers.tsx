"use client";

import { dirOf, TIME_ZONE, type Locale } from "@mahol/i18n";
import en from "@mahol/i18n/messages/en.json";
import ur from "@mahol/i18n/messages/ur.json";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { UiProvider } from "../components/ui-provider";

const catalogs = { en, ur } as const;

/**
 * Everything components need: next-intl messages for `locale`, Radix direction, toasts, Karachi time zone.
 * Used by Ladle stories, component tests and Playwright screenshots. Not used by the app (it has its own server setup).
 */
export function StoryProviders({
  locale = "en",
  now,
  children,
}: {
  locale?: Locale;
  /** Fixed "now" so relative/absolute times are stable in screenshots and tests. */
  now?: Date;
  children: ReactNode;
}) {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={catalogs[locale]}
      timeZone={TIME_ZONE}
      now={now}
    >
      <UiProvider dir={dirOf(locale)}>{children}</UiProvider>
    </NextIntlClientProvider>
  );
}
