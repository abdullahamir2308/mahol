import { LOCALE_COOKIE, resolveLocale, TIME_ZONE } from "@mahol/i18n";
import { loadMessages } from "@mahol/i18n/messages";
import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";

/**
 * Per-request next-intl config. The language is a user setting, not a URL segment:
 *   1. the NEXT_LOCALE cookie (set by the language switcher; Wave 2 also sets it from profiles.language),
 *   2. otherwise the browser's Accept-Language,
 *   3. otherwise English.
 * Dates are formatted in Asia/Karachi (design.md 2.6).
 */
export default getRequestConfig(async () => {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  const locale = resolveLocale({
    cookie: cookieStore.get(LOCALE_COOKIE)?.value,
    acceptLanguage: headerStore.get("accept-language"),
  });
  return { locale, messages: await loadMessages(locale), timeZone: TIME_ZONE };
});
