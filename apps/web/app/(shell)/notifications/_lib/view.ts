import { isNotificationType, notificationHref } from "@mahol/core";

/** What the list needs to draw one notification. Plain strings, so it can cross the server action boundary. */
export interface NotificationView {
  id: string;
  type: string;
  title: string;
  body: string;
  /** Where a tap goes (an in-app path). */
  href: string;
  unread: boolean;
  /** ISO time, for the `<time>` element. */
  createdAt: string;
  /** "2 hours ago", already formatted in the viewer's language. */
  timeLabel: string;
}

export interface NotificationRow {
  id: string;
  type: string;
  payload: unknown;
  read_at: string | null;
  created_at: string;
}

/** The two things the view needs from next-intl's translator. */
export interface NotifyTranslator {
  (key: string, values?: Record<string, string>): string;
  has(key: string): boolean;
}

export interface ViewText {
  /** `notify` catalog: `<type>.title`, `<type>.body`, `fallback.plan|actor|crew`. */
  notify: NotifyTranslator;
  /** `brand.name` in the viewer's language, for `{brand}` (the moderation notices say "{brand} cancelled it"). */
  brand: string;
  /** `notifications.list.unknownTitle` / `unknownBody`. */
  unknownTitle: string;
  unknownBody: string;
}

const FSI = String.fromCodePoint(0x2068);
const PDI = String.fromCodePoint(0x2069);
const MAX_VALUE_CHARS = 60;

/**
 * A name or title typed by someone else, made safe to put inside a sentence: control and bidi
 * control characters become spaces, runs of spaces collapse, the length is capped and the result is
 * wrapped in first-strong isolates so an Urdu name cannot reorder an English sentence (or the reverse).
 * Same treatment the push notification gets (supabase/functions/notify/templates.ts).
 */
export function isolateUserText(value: unknown, max = MAX_VALUE_CHARS): string {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const chars = Array.from(cleaned);
  const short = chars.length <= max ? cleaned : `${chars.slice(0, max - 1).join("")}…`;
  return `${FSI}${short}${PDI}`;
}

function payloadText(payload: unknown, key: string): unknown {
  return payload && typeof payload === "object" ? (payload as Record<string, unknown>)[key] : null;
}

/**
 * One row of the `notifications` table as the list shows it, in the same words as the push
 * notification (the `notify` catalog). A type this build doesn't know yet still gets a neutral line
 * that opens the list, never a blank row.
 */
export function toNotificationView(
  row: NotificationRow,
  text: ViewText,
  timeLabel: string,
): NotificationView {
  const known = isNotificationType(row.type) && text.notify.has(`${row.type}.title`);
  const values = {
    plan: isolateUserText(payloadText(row.payload, "plan_title")) || text.notify("fallback.plan"),
    actor: isolateUserText(payloadText(row.payload, "actor_name")) || text.notify("fallback.actor"),
    crew: isolateUserText(payloadText(row.payload, "crew_name")) || text.notify("fallback.crew"),
    brand: text.brand,
  };
  return {
    id: row.id,
    type: row.type,
    title: known ? text.notify(`${row.type}.title`, values) : text.unknownTitle,
    body: known ? text.notify(`${row.type}.body`, values) : text.unknownBody,
    href: notificationHref(row.type, row.payload),
    unread: row.read_at === null,
    createdAt: row.created_at,
    timeLabel,
  };
}
