import { TIME_ZONE } from "@mahol/i18n";
import { getFormatter, getTranslations } from "next-intl/server";
import { isolateLtr, sameKarachiDay } from "./time";

/** Date and time in Pakistan time, in the viewer's language (server side). */
export async function getWhenFormatter() {
  const [format, ui, plan] = await Promise.all([
    getFormatter(),
    getTranslations("ui"),
    getTranslations("plan"),
  ]);
  const time = (date: Date, plain = false) => {
    const text = format.dateTime(date, { hour: "numeric", minute: "2-digit", timeZone: TIME_ZONE });
    return plain ? text : isolateLtr(text);
  };
  const day = (date: Date, style: "short" | "long") =>
    format.dateTime(
      date,
      style === "short"
        ? { weekday: "short", day: "numeric", month: "short", timeZone: TIME_ZONE }
        : { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: TIME_ZONE },
    );

  /** `plain`: no bidi marks, for metadata and link previews (plain text, not rendered by us). */
  const when = (date: Date, style: "short" | "long" = "short", plain = false) =>
    ui("dateAndTime", { date: day(date, style), time: time(date, plain) });

  /** "Sunday, December 20, 2026, 6:00 PM to 9:00 PM"; multi-day plans show both dates. */
  const range = (start: Date, end: Date | null) => {
    const from = when(start, "long");
    if (!end || end.getTime() <= start.getTime()) return from;
    return plan("range", { from, to: sameKarachiDay(start, end) ? time(end) : when(end, "long") });
  };

  /** The time line under the date tile: "6:00 PM to 9:00 PM"; multi-day plans name the end date. */
  const timeRange = (start: Date, end: Date | null) => {
    const from = time(start);
    if (!end || end.getTime() <= start.getTime()) return from;
    return plan("range", { from, to: sameKarachiDay(start, end) ? time(end) : when(end, "short") });
  };

  return { when, range, timeRange };
}
