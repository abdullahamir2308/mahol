"use client";

import { Button, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type MouseEvent } from "react";
import {
  loadMoreNotificationsAction,
  markAllNotificationsReadAction,
  markNotificationsReadAction,
} from "../actions";
import type { NotificationView } from "../_lib/view";
import { NotificationIcon } from "./notification-icon";

/** A click that should keep the browser's own behaviour (new tab, new window, download). */
function isModifiedClick(event: MouseEvent): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
}

/**
 * The S11 list: unread dot, tap to open (and mark read), "Mark all as read" and "Show older".
 * Items arrive already worded in the viewer's language; the buttons and counts use the catalog.
 */
export function NotificationList({
  initialItems,
  initialCursor,
  initialUnread,
}: {
  initialItems: NotificationView[];
  initialCursor: string | null;
  initialUnread: number;
}) {
  const t = useTranslations("notifications.list");
  const router = useRouter();
  const { toast } = useToast();
  const [items, setItems] = useState(initialItems);
  const [cursor, setCursor] = useState(initialCursor);
  const [unread, setUnread] = useState(initialUnread);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [loadingMore, startLoadMore] = useTransition();

  function markLocally(ids: readonly string[]) {
    const open = new Set(
      items.filter((item) => item.unread && ids.includes(item.id)).map((i) => i.id),
    );
    if (open.size === 0) return;
    setItems((all) => all.map((item) => (open.has(item.id) ? { ...item, unread: false } : item)));
    setUnread((count) => Math.max(0, count - open.size));
  }

  async function markRead(item: NotificationView): Promise<void> {
    if (!item.unread) return;
    markLocally([item.id]);
    try {
      await markNotificationsReadAction({ ids: [item.id] });
    } catch {
      // The destination page opens anyway; the dot comes back on the next visit if this failed.
    }
  }

  function open(event: MouseEvent<HTMLAnchorElement>, item: NotificationView) {
    if (isModifiedClick(event)) {
      void markRead(item);
      return;
    }
    // Mark first, then go: a navigation can cut a request that is still in flight short.
    event.preventDefault();
    startTransition(async () => {
      await markRead(item);
      router.push(item.href);
    });
  }

  function markAll() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await markAllNotificationsReadAction();
        if (result.status === "error") {
          setError(t("markFailed"));
          return;
        }
        setItems((all) => all.map((item) => ({ ...item, unread: false })));
        setUnread(0);
        toast({ title: t("markAllReadDone"), tone: "success" });
        router.refresh();
      } catch {
        setError(t("markFailed"));
      }
    });
  }

  function loadMore() {
    if (!cursor) return;
    setError(null);
    startLoadMore(async () => {
      try {
        const result = await loadMoreNotificationsAction({ cursor });
        if (result.status === "error") {
          setError(t("loadFailed"));
          return;
        }
        setItems((all) => {
          const known = new Set(all.map((item) => item.id));
          return [...all, ...result.items.filter((item) => !known.has(item.id))];
        });
        setCursor(result.nextCursor);
      } catch {
        setError(t("loadFailed"));
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <p className="text-meta text-muted" data-testid="unread-summary" aria-live="polite">
          {unread > 0 ? t("unreadCount", { count: unread }) : null}
        </p>
        {unread > 0 ? (
          <Button variant="ghost" onClick={markAll} loading={pending} data-testid="mark-all-read">
            {t("markAllRead")}
          </Button>
        ) : null}
      </div>

      <ul
        aria-label={t("label")}
        className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface"
      >
        {items.map((item) => (
          <li key={item.id} data-testid="notification" data-unread={item.unread || undefined}>
            <Link
              href={item.href}
              onClick={(event) => open(event, item)}
              className="flex min-h-16 items-start gap-3 p-4 hover:bg-sand focus-visible:bg-sand"
            >
              <NotificationIcon type={item.type} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span
                  className={
                    item.unread
                      ? "text-body font-bold text-ink break-words"
                      : "text-body font-medium text-ink break-words"
                  }
                >
                  {item.title}
                </span>
                <span className="text-meta text-muted break-words">{item.body}</span>
                <time dateTime={item.createdAt} className="text-caption text-muted">
                  {item.timeLabel}
                </time>
              </span>
              {item.unread ? (
                <span className="mt-2 shrink-0">
                  <span aria-hidden="true" className="block size-3 rounded-pill bg-accent" />
                  <span className="sr-only">{t("unread")}</span>
                </span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>

      {error ? (
        <p role="alert" className="text-meta font-medium text-accent-text">
          {error}
        </p>
      ) : null}

      {cursor ? (
        <Button
          variant="secondary"
          onClick={loadMore}
          loading={loadingMore}
          className="self-center"
          data-testid="load-more"
        >
          {loadingMore ? t("loadingMore") : t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}
