import { TIME_ZONE } from "@mahol/i18n";
import { useFormatter, useTranslations } from "next-intl";

/** Unicode isolates: keep a left-to-right run (a time like "6:00 PM") intact inside right-to-left text. */
const LRI = "⁦";
const PDI = "⁩";
export const isolateLtr = (text: string) => `${LRI}${text}${PDI}`;

/**
 * Formats an instant in Pakistan time for display, e.g. "Sun, Dec 20, 6:00 PM".
 * The time run is isolated so Urdu (RTL) text reads "... 6:00 PM" and not "PM 6:00 ...".
 * Server-safe: uses next-intl hooks only.
 */
export function useWhen() {
  const format = useFormatter();
  const t = useTranslations("ui");
  return (date: Date, style: "short" | "long" = "short"): string => {
    const day = format.dateTime(
      date,
      style === "short"
        ? { weekday: "short", day: "numeric", month: "short", timeZone: TIME_ZONE }
        : { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: TIME_ZONE },
    );
    const time = format.dateTime(date, { hour: "numeric", minute: "2-digit", timeZone: TIME_ZONE });
    return t("dateAndTime", { date: day, time: isolateLtr(time) });
  };
}
