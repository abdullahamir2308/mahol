"use client";

import type { ChatMessage } from "@mahol/core";
import { useToast } from "@mahol/ui";
import { ArrowLeft, Info } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useChatRoom } from "../_lib/use-chat-room";
import { Composer } from "./composer";
import { ConnectionBanner } from "./connection-banner";
import { MessageList } from "./message-list";

// The report / hide sheet (Radix Dialog) loads when somebody first opens a message's menu.
const loadSheet = () => import("./message-sheet");
const MessageSheet = lazy(loadSheet);

export interface ChatRoomProps {
  planId: string;
  planTitle: string;
  viewerId: string;
  /** Moderators and admins can hide messages. */
  isModerator: boolean;
  /** "cancelled": readable, not writable. */
  readOnly: "cancelled" | null;
  messages: ChatMessage[];
  hasMore: boolean;
  names: Record<string, string>;
}

/**
 * Follows the visible viewport (the area above the phone keyboard), so the message box stays on
 * screen when the keyboard opens. `null` until measured, and on browsers without the API.
 */
function useVisibleViewport(): { height: number; top: number } | null {
  const [box, setBox] = useState<{ height: number; top: number } | null>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () =>
      setBox({ height: Math.round(viewport.height), top: Math.round(viewport.offsetTop) });
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  return box;
}

/**
 * S10: the plan chat. A full-screen room on phones (it covers the page header: the chat has its own
 * header with a way back), a framed panel from 1024px under the desktop top bar.
 */
export function ChatRoom({
  planId,
  planTitle,
  viewerId,
  isModerator,
  readOnly,
  messages,
  hasMore,
  names,
}: ChatRoomProps) {
  const t = useTranslations("chat");
  const { toast } = useToast();
  const viewport = useVisibleViewport();
  const { controller, snapshot } = useChatRoom({
    planId,
    viewerId,
    messages,
    hasMore,
    names,
    canPost: readOnly === null,
  });
  const [openFor, setOpenFor] = useState<{ id: string; trigger: HTMLElement } | null>(null);

  const onLoadOlder = useCallback(() => void controller.loadOlder(), [controller]);
  const onRetry = useCallback((id: string) => controller.retry(id), [controller]);
  const onDiscard = useCallback((id: string) => controller.discard(id), [controller]);
  const onActions = useCallback((id: string, trigger: HTMLElement) => {
    void loadSheet();
    setOpenFor({ id, trigger });
  }, []);
  const closeSheet = useCallback(() => {
    setOpenFor((current) => {
      // Give focus back to the button that opened the menu.
      current?.trigger.focus();
      return null;
    });
  }, []);

  return (
    <section
      aria-label={t("title")}
      data-chat-room=""
      data-connection={snapshot.connection}
      style={
        viewport
          ? ({
              "--chat-h": `${viewport.height}px`,
              "--chat-top": `${viewport.top}px`,
            } as React.CSSProperties)
          : undefined
      }
      className="fixed inset-x-0 top-[var(--chat-top,0px)] z-40 flex h-[var(--chat-h,100dvh)] flex-col bg-canvas lg:static lg:mx-auto lg:h-[calc(100dvh-9rem)] lg:max-w-[44rem] lg:overflow-hidden lg:rounded-card lg:border lg:border-line"
    >
      <header className="flex items-center gap-1 border-b border-line bg-surface px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
        <Link
          href={`/p/${planId}`}
          aria-label={t("back")}
          className="flex size-11 shrink-0 items-center justify-center rounded-pill text-ink transition-colors hover:bg-sand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          <ArrowLeft aria-hidden="true" className="size-5 rtl:-scale-x-100" />
        </Link>
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="text-card-title truncate text-ink">{planTitle}</h1>
          <p className="text-caption text-muted">{t("title")}</p>
        </div>
      </header>

      <ConnectionBanner connection={snapshot.connection} waiting={snapshot.waiting} />

      {readOnly ? (
        <p
          role="note"
          className="flex items-start gap-2 border-b border-line bg-sand px-4 py-2.5 text-meta text-ink"
        >
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {t("states.cancelled")}
        </p>
      ) : null}

      <MessageList
        items={snapshot.items}
        viewerId={viewerId}
        names={snapshot.names}
        hasMore={snapshot.hasMore}
        loadingOlder={snapshot.loadingOlder}
        olderFailed={snapshot.olderFailed}
        canAct
        onLoadOlder={onLoadOlder}
        onRetry={onRetry}
        onDiscard={onDiscard}
        onActions={onActions}
      />

      {readOnly ? (
        <p className="border-t border-line bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-meta text-muted">
          {t("composer.readOnly")}
        </p>
      ) : (
        <Composer onSend={(text) => controller.send(text)} />
      )}

      {openFor ? (
        <Suspense fallback={null}>
          <MessageSheet
            messageId={openFor.id}
            canHide={isModerator}
            onClose={closeSheet}
            onReport={(input) => controller.report(input)}
            onHide={async (id) => {
              const ok = await controller.hide(id);
              if (!ok) toast({ title: t("hide.error"), tone: "error" });
              return ok;
            }}
          />
        </Suspense>
      ) : null}
    </section>
  );
}
