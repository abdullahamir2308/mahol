"use client";

import { CHAT_RATE_LIMIT_PER_MINUTE, chatDate, type ChatFailure, type ChatRow } from "@mahol/core";
import { TIME_ZONE } from "@mahol/i18n";
import { cn, isolateLtr } from "@mahol/ui";
import { BellRing, CircleAlert, Clock, Ellipsis, UserMinus, UserPlus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { memo } from "react";
import { withBdiName } from "../../_lib/person-name";

export interface BubbleProps {
  row: ChatRow;
  own: boolean;
  /** Who wrote it ("Ali R."), already resolved; empty when this viewer can't see the person. */
  sender: string;
  /** System messages: who it is about, already resolved. */
  subject: string;
  /** The report / hide menu is available (not on your own or system messages). */
  canAct: boolean;
  onRetry: (id: string) => void;
  onDiscard: (id: string) => void;
  onActions: (id: string, trigger: HTMLElement) => void;
}

const SYSTEM_ICONS = {
  member_joined: UserPlus,
  member_left: UserMinus,
  plan_starting_soon: BellRing,
} as const;

function useClock() {
  const format = useFormatter();
  return (iso: string): { time: string; iso: string } | null => {
    const date = chatDate(iso);
    if (!date) return null;
    const time = format.dateTime(date, { hour: "numeric", minute: "2-digit", timeZone: TIME_ZONE });
    // Keep "6:00 PM" together inside right-to-left text.
    return { time: isolateLtr(time), iso: date.toISOString() };
  };
}

function SystemMessage({ row, subject }: Pick<BubbleProps, "row" | "subject">) {
  const t = useTranslations("chat");
  const event = row.item.event ?? "";
  const known = event in SYSTEM_ICONS;
  const Icon = known ? SYSTEM_ICONS[event as keyof typeof SYSTEM_ICONS] : Clock;
  const reminder = event === "plan_starting_soon";
  const text =
    event === "member_joined" || event === "member_left"
      ? withBdiName((name) => t(`system.${event}`, { name }), subject)
      : reminder
        ? t("system.plan_starting_soon")
        : t("system.unknown");
  return (
    <li
      data-kind="system"
      data-event={event}
      className={cn("flex justify-center", row.showDay ? "mt-1" : "mt-3", "mb-1")}
    >
      <span
        className={cn(
          "inline-flex max-w-[90%] items-center gap-2 rounded-pill px-3 py-1.5 text-caption",
          reminder ? "bg-accent-tint text-ink" : "bg-sand text-muted",
        )}
      >
        <Icon
          aria-hidden="true"
          className={cn("size-4 shrink-0", reminder ? "text-accent-text" : "text-muted")}
        />
        <span className="break-words">{text}</span>
      </span>
    </li>
  );
}

/** The reason line under a message that wasn't sent. */
function FailureNote({ failure }: { failure: ChatFailure | null }) {
  const t = useTranslations("chat");
  const reason = failure ?? "unknown";
  return (
    <span className="text-meta text-accent-text">
      {t(`failure.${reason}`, { limit: CHAT_RATE_LIMIT_PER_MINUTE })}
    </span>
  );
}

/**
 * One message. Yours sit on the end side in ink; everyone else's on the start side on white with a
 * thin line. Tails use logical corners, so everything mirrors in Urdu. A message still on its way
 * says "Sending"; one that failed says why and offers Retry and Delete (never colour alone).
 */
export const Bubble = memo(function Bubble({
  row,
  own,
  sender,
  subject,
  canAct,
  onRetry,
  onDiscard,
  onActions,
}: BubbleProps) {
  const t = useTranslations("chat");
  const clock = useClock();
  const { item } = row;

  if (item.kind === "system") return <SystemMessage row={row} subject={subject} />;

  const when = clock(item.createdAt);
  const pending = item.status === "pending";
  const failed = item.status === "failed";
  const label = sender || t("unknownSender");

  return (
    <li
      id={`msg-${item.id}`}
      data-kind="user"
      data-own={own || undefined}
      data-status={item.status}
      className={cn(
        "flex flex-col gap-1",
        own ? "items-end" : "items-start",
        row.showSender ? "mt-3" : "mt-0.5",
      )}
    >
      {row.showSender && !own ? (
        <span aria-hidden="true" className="px-3 text-caption text-muted">
          <bdi>{label}</bdi>
        </span>
      ) : null}
      <div className={cn("flex max-w-[88%] items-end gap-1", own && "flex-row-reverse")}>
        <div
          className={cn(
            "min-w-0 rounded-card px-4 py-2.5",
            own
              ? failed
                ? "rounded-ee-[6px] border border-accent-text bg-accent-tint text-ink"
                : "rounded-ee-[6px] bg-ink text-canvas"
              : "rounded-es-[6px] border border-line bg-surface text-ink",
            pending && "opacity-70",
          )}
        >
          <span className="sr-only">
            {own ? t("you") : t("from", { name: label })}
            {": "}
          </span>
          {item.anonymised ? (
            // The sender deleted their account (W2.8): never show the stored placeholder.
            <p className="text-body text-muted italic" data-testid="message-deleted">
              {t("deleted")}
            </p>
          ) : (
            <p dir="auto" className="text-body break-words whitespace-pre-wrap">
              {item.body}
            </p>
          )}
        </div>
        {!own && canAct && !item.anonymised ? (
          <button
            type="button"
            aria-label={t("actions.open", { name: label })}
            aria-haspopup="dialog"
            onClick={(event) => onActions(item.id, event.currentTarget)}
            className="flex size-11 shrink-0 items-center justify-center rounded-pill text-muted transition-colors hover:bg-sand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            <Ellipsis aria-hidden="true" className="size-5" />
          </button>
        ) : null}
      </div>
      {failed ? (
        <div
          role="group"
          className="flex max-w-[88%] flex-col gap-1 px-1"
          data-failure={item.failure}
        >
          <span className="flex items-start gap-1.5">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent-text" />
            <span className="flex flex-col">
              <span className="text-meta font-semibold text-ink">{t("status.failed")}</span>
              <FailureNote failure={item.failure} />
            </span>
          </span>
          <span className="flex gap-1">
            <button
              type="button"
              onClick={() => onRetry(item.id)}
              className="min-h-11 rounded-pill px-3 text-meta font-semibold text-ink underline underline-offset-4 hover:bg-sand"
            >
              {t("retry")}
            </button>
            <button
              type="button"
              onClick={() => onDiscard(item.id)}
              className="min-h-11 rounded-pill px-3 text-meta font-medium text-muted underline underline-offset-4 hover:bg-sand"
            >
              {t("discard")}
            </button>
          </span>
        </div>
      ) : pending ? (
        <span className="flex items-center gap-1 px-3 text-caption text-muted">
          <Clock aria-hidden="true" className="size-3.5" />
          {t("status.sending")}
        </span>
      ) : row.showTime && when ? (
        <time dateTime={when.iso} className="num px-3 text-caption text-muted">
          {when.time}
        </time>
      ) : null}
    </li>
  );
});
