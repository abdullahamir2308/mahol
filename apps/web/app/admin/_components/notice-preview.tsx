import {
  CONTACT_MARKER,
  ContactText,
} from "@/app/(auth)/account-status/_components/contact-address";
import type { ContactInfo } from "@/app/(auth)/account-status/_lib/contact";
import { isolateUserText } from "@/app/(shell)/notifications/_lib/view";
import {
  plannedNotices,
  type NoticeId,
  type ReportAction,
  type ReportTargetType,
} from "@mahol/core";
import { useTranslations } from "next-intl";

type PushNoticeId = Exclude<NoticeId, "suspended" | "banned">;
const isStatusNotice = (id: NoticeId): id is "suspended" | "banned" =>
  id === "suspended" || id === "banned";

/**
 * "What the person will be told": shown in the confirmation of an action, before the moderator
 * confirms it. It prints the real catalog wording (the same strings the notification and the
 * account-status screen use), so what is read here is what is sent. It never mentions who reported or
 * what the moderator wrote in the note: neither is ever part of a notice.
 *
 * Moderators can't read `app_settings`, so for them `linkedBan` is null and the sentence about a linked
 * account says it applies unless an admin switched it off.
 */
export function NoticePreview({
  action,
  targetType,
  accountDeleted,
  planTitle,
  personName,
  contact,
  linkedBan,
}: {
  action: ReportAction;
  targetType: ReportTargetType;
  /** The reported person's account is gone (known from the report or from the kept copy). */
  accountDeleted: boolean;
  planTitle: string | null;
  personName: string | null;
  contact: ContactInfo;
  /** `app_settings.ban_linked_accounts`; null = the viewer can't read it (a moderator). */
  linkedBan: boolean | null;
}) {
  const t = useTranslations("admin.notice");
  const tn = useTranslations("notify");
  const ts = useTranslations("accountStatus");
  const brand = useTranslations("brand")("name");

  const plan = isolateUserText(planTitle) || tn("fallback.plan");
  const notices = accountDeleted ? [] : plannedNotices({ action, targetType });
  const language = notices.length > 0;
  const afterSignIn = notices.some((n) => isStatusNotice(n.notice));
  const numberBlocked = action === "ban";
  const linked =
    numberBlocked && accountDeleted
      ? linkedBan === null
        ? t("linkedMaybe")
        : linkedBan
          ? t("linkedOn")
          : t("linkedOff")
      : null;

  return (
    <section
      aria-labelledby={`notice-heading-${action}`}
      className="flex flex-col gap-3 rounded-card border border-line bg-sand p-3"
      data-testid="notice-preview"
      data-action={action}
    >
      <h3 id={`notice-heading-${action}`} className="text-card-title">
        {personName ? t("headingNamed", { name: isolateUserText(personName) }) : t("heading")}
      </h3>
      {notices.length === 0 && !accountDeleted ? <p className="text-body">{t("none")}</p> : null}
      {accountDeleted ? <p className="text-body">{t("accountGone")}</p> : null}
      {notices.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {notices.map(({ audience, notice }) => (
            <li
              key={`${audience}-${notice}`}
              className="flex flex-col gap-1"
              data-testid="notice-preview-item"
              data-notice={notice}
              data-audience={audience}
            >
              <span className="text-caption text-muted">{t(audience)}</span>
              <div className="rounded-input border border-line bg-surface p-3">
                {isStatusNotice(notice) ? (
                  <>
                    <p className="text-card-title">{ts(`${notice}.title`, { brand })}</p>
                    <p className="text-body">
                      <ContactText
                        text={ts(`${notice}.body`, { brand, contact: CONTACT_MARKER })}
                        contact={contact}
                      />
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-card-title">
                      {tn(`${notice as PushNoticeId}.title`, { brand, plan })}
                    </p>
                    <p className="text-body">
                      {tn(`${notice as PushNoticeId}.body`, { brand, plan })}
                    </p>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {afterSignIn ? <p className="text-meta text-muted">{t("afterSignIn")}</p> : null}
      {language ? <p className="text-meta text-muted">{t("language")}</p> : null}
      {numberBlocked ? <p className="text-meta">{t("numberBlocked")}</p> : null}
      {linked ? (
        <p className="text-meta" data-testid="notice-linked">
          {linked}
        </p>
      ) : null}
    </section>
  );
}
