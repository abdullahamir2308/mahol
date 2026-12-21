"use client";

import { buildChatRows, chatDate, chatDayKey, type ChatItem } from "@mahol/core";
import { TIME_ZONE } from "@mahol/i18n";
import { EmptyState, LoadingDots } from "@mahol/ui";
import { ArrowDown } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Bubble } from "./bubble";

export interface MessageListProps {
  items: readonly ChatItem[];
  viewerId: string;
  names: Readonly<Record<string, string>>;
  hasMore: boolean;
  loadingOlder: boolean;
  olderFailed: boolean;
  /** Report / hide are offered on other people's messages. */
  canAct: boolean;
  onLoadOlder: () => void;
  onRetry: (id: string) => void;
  onDiscard: (id: string) => void;
  onActions: (id: string, trigger: HTMLElement) => void;
}

/** Within this many pixels of the bottom counts as "reading the latest". */
const NEAR_BOTTOM_PX = 96;

function reducedMotion(): boolean {
  return (
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * The scrolling message list: newest at the bottom, older pages load as you scroll up (the scroll
 * position is kept, so nothing jumps), and new messages follow you only while you are at the bottom;
 * otherwise a "new messages" pill offers the jump. It is a `log` live region, so screen readers hear
 * each message as it arrives.
 */
export function MessageList({
  items,
  viewerId,
  names,
  hasMore,
  loadingOlder,
  olderFailed,
  canAct,
  onLoadOlder,
  onRetry,
  onDiscard,
  onActions,
}: MessageListProps) {
  const t = useTranslations("chat");
  const format = useFormatter();
  const scroller = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const previous = useRef<{
    first: string | null;
    last: string | null;
    height: number;
    top: number;
  }>({
    first: null,
    last: null,
    height: 0,
    top: 0,
  });
  const [unseen, setUnseen] = useState(0);

  const rows = useMemo(() => buildChatRows(items, TIME_ZONE), [items]);
  // "Today" and "Yesterday" follow the clock, so a chat left open past midnight stays right.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const today = chatDayKey(new Date(now).toISOString(), TIME_ZONE);
  const yesterday = chatDayKey(new Date(now - 86_400_000).toISOString(), TIME_ZONE);

  function dayLabel(dayKey: string, createdAt: string): string {
    if (dayKey === today) return t("day.today");
    if (dayKey === yesterday) return t("day.yesterday");
    const date = chatDate(createdAt);
    return date
      ? format.dateTime(date, {
          weekday: "short",
          day: "numeric",
          month: "short",
          timeZone: TIME_ZONE,
        })
      : dayKey;
  }

  function scrollToBottom(smooth: boolean) {
    const el = scroller.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth && !reducedMotion() ? "smooth" : "auto" });
    nearBottom.current = true;
    setUnseen(0);
  }

  // Keep the view right whenever the list changes: stay put when older pages are added above,
  // follow new messages at the bottom, or count them when the reader has scrolled up.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const prev = previous.current;
    const first = items[0]?.id ?? null;
    const last = items[items.length - 1]?.id ?? null;
    const lastItem = items[items.length - 1];

    if (prev.first === null && prev.last === null) {
      el.scrollTop = el.scrollHeight; // first paint of the room: the latest message
    } else if (first !== prev.first && last === prev.last) {
      el.scrollTop = prev.top + (el.scrollHeight - prev.height); // older page added above
    } else if (last !== prev.last && lastItem) {
      if (nearBottom.current || lastItem.senderId === viewerId) scrollToBottom(true);
      else setUnseen((n) => n + 1);
    }
    previous.current = { first, last, height: el.scrollHeight, top: el.scrollTop };
    // scrollToBottom only touches refs and setUnseen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  // Load older messages as the top of the list comes into view.
  useEffect(() => {
    const el = top.current;
    if (!el || !hasMore || loadingOlder || olderFailed) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onLoadOlder();
      },
      { root: scroller.current, rootMargin: "160px 0px 0px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loadingOlder, olderFailed, onLoadOlder, items.length]);

  function onScroll() {
    const el = scroller.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    nearBottom.current = near;
    previous.current.top = el.scrollTop;
    if (near && unseen > 0) setUnseen(0);
  }

  const empty = rows.length === 0 && !hasMore;

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        onScroll={onScroll}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label={t("log")}
        tabIndex={0}
        className="absolute inset-0 overflow-y-auto overscroll-contain px-3 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink"
      >
        <div ref={top} aria-hidden="true" className="h-px" />
        {hasMore ? (
          <div className="flex justify-center pb-2">
            {loadingOlder ? (
              <span role="status" className="flex items-center gap-2 py-2 text-meta text-muted">
                <LoadingDots decorative size={18} />
                {t("history.loading")}
              </span>
            ) : (
              <button
                type="button"
                onClick={onLoadOlder}
                className="min-h-11 rounded-pill border border-line bg-surface px-4 text-meta font-semibold text-ink hover:bg-sand"
              >
                {olderFailed ? t("retry") : t("history.more")}
              </button>
            )}
          </div>
        ) : rows.length > 0 ? (
          <p className="pb-2 text-center text-caption text-muted">{t("history.start")}</p>
        ) : null}

        {empty ? (
          <EmptyState
            headingLevel={2}
            title={t("empty.title")}
            description={t("empty.description")}
            className="py-10"
          />
        ) : (
          <ol className="flex flex-col">
            {rows.map((row) => {
              const { item } = row;
              const own = item.senderId === viewerId;
              return (
                <RowGroup
                  key={item.id}
                  showDay={row.showDay}
                  label={dayLabel(row.dayKey, item.createdAt)}
                >
                  <Bubble
                    row={row}
                    own={own}
                    sender={item.senderId ? (own ? "" : (names[item.senderId] ?? "")) : ""}
                    subject={
                      item.subjectId
                        ? item.subjectId === viewerId
                          ? t("you")
                          : (names[item.subjectId] ?? t("unknownSender"))
                        : t("unknownSender")
                    }
                    canAct={canAct && !own && item.kind === "user" && item.status === "sent"}
                    onRetry={onRetry}
                    onDiscard={onDiscard}
                    onActions={onActions}
                  />
                </RowGroup>
              );
            })}
          </ol>
        )}
      </div>

      {unseen > 0 ? (
        <button
          type="button"
          onClick={() => scrollToBottom(true)}
          className="shadow-float absolute inset-x-0 bottom-3 mx-auto flex min-h-11 w-fit items-center gap-2 rounded-pill bg-ink px-4 text-meta font-semibold text-canvas"
        >
          <ArrowDown aria-hidden="true" className="size-4" />
          {t("newMessages", { count: unseen })}
        </button>
      ) : null}
    </div>
  );
}

/** A day divider (when the day changes) followed by the message itself. */
function RowGroup({
  showDay,
  label,
  children,
}: {
  showDay: boolean;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <>
      {showDay ? (
        // A plain list item: `role="separator"` on an <li> breaks the list (axe "list"), and the day is
        // useful to a screen reader as text.
        <li className="mt-4 mb-1 flex justify-center">
          <span className="rounded-pill bg-sand px-3 py-1 text-caption text-muted">{label}</span>
        </li>
      ) : null}
      {children}
    </>
  );
}
