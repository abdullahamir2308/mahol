import type { Locale } from "@mahol/i18n";
import type { Messages } from "@mahol/i18n/messages";

// Type-safe keys for useTranslations / getTranslations across the app.
declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: Messages;
  }
}
