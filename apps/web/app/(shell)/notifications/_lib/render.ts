import { getFormatter, getTranslations } from "next-intl/server";
import { toNotificationView, type NotificationRow, type NotificationView } from "./view";

/**
 * Rows to list items in the viewer's language (server only: it reads the request's locale). The
 * words come from the same `notify` catalog as the push notifications, so the list and the lock
 * screen never disagree.
 */
export async function renderNotificationViews(
  rows: readonly NotificationRow[],
  now: Date = new Date(),
): Promise<NotificationView[]> {
  const [notify, list, brand, format] = await Promise.all([
    getTranslations("notify"),
    getTranslations("notifications.list"),
    getTranslations("brand"),
    getFormatter(),
  ]);
  const text = {
    notify: notify as unknown as Parameters<typeof toNotificationView>[1]["notify"],
    brand: brand("name"),
    unknownTitle: list("unknownTitle"),
    unknownBody: list("unknownBody"),
  };
  return rows.map((row) =>
    toNotificationView(row, text, format.relativeTime(new Date(row.created_at), now)),
  );
}
