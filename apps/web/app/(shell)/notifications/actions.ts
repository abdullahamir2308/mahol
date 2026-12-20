"use server";

import { withActionContext } from "@/lib/log";
import { decodeNotificationCursor, loadMoreInputSchema, markReadInputSchema } from "@mahol/core";
import { toMaholDbError } from "@mahol/db";
import { revalidatePath } from "next/cache";
import { getActor } from "../plans/_lib/actor";
import { renderNotificationViews } from "./_lib/render";
import { loadNotificationsPage } from "./_lib/load";
import type { NotificationView } from "./_lib/view";

export type NotificationActionResult = { status: "ok" } | { status: "error"; code: string };

export type LoadMoreResult =
  | { status: "ok"; items: NotificationView[]; nextCursor: string | null }
  | { status: "error"; code: string };

/**
 * Marks the given notifications as opened. Only `read_at` is ever written (the one column the
 * database lets a person change) and only on the person's own rows (RLS), so a crafted id list can't
 * touch anyone else's.
 */
export const markNotificationsReadAction = withActionContext(
  "markNotificationsRead",
  async (input: unknown): Promise<NotificationActionResult> => {
    const parsed = markReadInputSchema.safeParse(input);
    if (!parsed.success) return { status: "error", code: "invalid_input" };
    const actor = await getActor();
    if (!actor.ok) return { status: "error", code: "not_authenticated" };

    const { error } = await actor.client
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("user_id", actor.user.id)
      .in("id", parsed.data.ids)
      .is("read_at", null);
    if (error) throw toMaholDbError(error);

    // The unread badge is part of the shell layout, so refresh every signed-in page.
    revalidatePath("/", "layout");
    return { status: "ok" };
  },
);

/** "Mark all as read": every unread notification of the person. */
export const markAllNotificationsReadAction = withActionContext(
  "markAllNotificationsRead",
  async (): Promise<NotificationActionResult> => {
    const actor = await getActor();
    if (!actor.ok) return { status: "error", code: "not_authenticated" };

    const { error } = await actor.client
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("user_id", actor.user.id)
      .is("read_at", null);
    if (error) throw toMaholDbError(error);

    revalidatePath("/", "layout");
    return { status: "ok" };
  },
);

/** The next (older) page for "Show older". The cursor is checked before it goes anywhere near a query. */
export const loadMoreNotificationsAction = withActionContext(
  "loadMoreNotifications",
  async (input: unknown): Promise<LoadMoreResult> => {
    const parsed = loadMoreInputSchema.safeParse(input);
    const cursor = parsed.success ? decodeNotificationCursor(parsed.data.cursor) : null;
    if (!cursor) return { status: "error", code: "invalid_input" };
    const actor = await getActor();
    if (!actor.ok) return { status: "error", code: "not_authenticated" };

    const page = await loadNotificationsPage(actor.client, actor.user.id, cursor);
    return {
      status: "ok",
      items: await renderNotificationViews(page.rows),
      nextCursor: page.nextCursor,
    };
  },
);
