import {
  encodeNotificationCursor,
  NOTIFICATION_PAGE_SIZE,
  type NotificationCursor,
} from "@mahol/core";
import { toMaholDbError, type MaholClient } from "@mahol/db";
import type { NotificationRow } from "./view";

export interface NotificationsPage {
  rows: NotificationRow[];
  /** Cursor of the next (older) page, or null when this was the last one. */
  nextCursor: string | null;
}

const COLUMNS = "id, type, payload, read_at, created_at" as const;

/**
 * One page of the person's own notifications, newest first. RLS limits the rows to theirs; the
 * explicit user filter keeps the query on the (user, created_at, id) index. Paging is keyset: the
 * cursor is the last row of the previous page, so new notifications arriving meanwhile never shift it.
 * Asks for one row more than a page to know whether another page exists.
 */
export async function loadNotificationsPage(
  client: MaholClient,
  userId: string,
  cursor: NotificationCursor | null,
  pageSize: number = NOTIFICATION_PAGE_SIZE,
): Promise<NotificationsPage> {
  let query = client
    .from("notifications")
    .select(COLUMNS)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(pageSize + 1);
  if (cursor) {
    // The cursor was validated (ISO timestamp and uuid), so it carries no filter syntax.
    query = query.or(
      `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
    );
  }
  const { data, error } = await query;
  if (error) throw toMaholDbError(error);

  const rows = (data ?? []) as NotificationRow[];
  const page = rows.slice(0, pageSize);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > pageSize && last
      ? encodeNotificationCursor({ createdAt: last.created_at, id: last.id })
      : null;
  return { rows: page, nextCursor };
}

/** How many notifications the person hasn't opened (for the nav badge). 0 when logged out or on error. */
export async function countUnread(client: MaholClient, userId: string | null): Promise<number> {
  if (!userId) return 0;
  const { count, error } = await client
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("read_at", null);
  // The badge is a nicety: never let it take a page down.
  return error ? 0 : (count ?? 0);
}
