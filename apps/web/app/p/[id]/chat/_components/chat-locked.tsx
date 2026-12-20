import { buttonClassName, LockedCard } from "@mahol/ui";
import { MessageCircleOff } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { CHAT_RETENTION_DAYS, type ChatBlockedReason } from "@mahol/core";
import { TIME_ZONE } from "@mahol/i18n";

const BLOCKED_KEYS = {
  not_joined: "notJoined",
  pending: "pending",
  waitlisted: "waitlisted",
} as const satisfies Record<ChatBlockedReason, string>;

/**
 * The chat is for people who are going: anyone else (not joined, waiting for approval, on the
 * waitlist) gets a calm explanation and a way back to the plan, never a glimpse of the messages.
 */
export async function ChatBlocked({
  planId,
  reason,
}: {
  planId: string;
  reason: ChatBlockedReason;
}) {
  const t = await getTranslations("chat.states");
  const key = BLOCKED_KEYS[reason];
  return (
    <div className="mx-auto w-full max-w-[35rem] py-4 lg:py-8">
      <LockedCard
        variant="page"
        headingLevel={1}
        title={t(`${key}.title`)}
        description={t(`${key}.description`)}
        action={
          <Link href={`/p/${planId}`} className={buttonClassName()}>
            {t(`${key}.action`)}
          </Link>
        }
      />
    </div>
  );
}

/** More than 14 days after the plan ended: the database no longer returns any message. */
export async function ChatClosed({ planId, closedAt }: { planId: string; closedAt: string }) {
  const [t, format] = await Promise.all([getTranslations("chat.states.closed"), getFormatter()]);
  const date = format.dateTime(new Date(closedAt), {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: TIME_ZONE,
  });
  return (
    <div className="mx-auto w-full max-w-[35rem] py-4 lg:py-8">
      <LockedCard
        variant="page"
        headingLevel={1}
        icon={<MessageCircleOff className="size-6" />}
        title={t("title")}
        description={t("description", { days: CHAT_RETENTION_DAYS, date })}
        action={
          <Link href={`/p/${planId}`} className={buttonClassName()}>
            {t("action")}
          </Link>
        }
      />
    </div>
  );
}
