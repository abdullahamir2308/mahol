import { REPORT_ACTIONS, reportAgeMs, reportSlaState, type ReportAction } from "@mahol/core";
import { Badge } from "@mahol/ui";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { withBdiName } from "@/app/p/[id]/_lib/person-name";
import { contactInfo } from "@/app/(auth)/account-status/_lib/contact";
import { personName } from "@/lib/admin/format";
import type { Locale } from "@mahol/i18n";
import type { ReportView } from "@/lib/admin/queries";
import { Card, Fact } from "../../_components/card";
import { SlaBadge } from "../../_components/sla-badge";
import { ageText } from "../../_lib/age";
import { ReportActions } from "./report-actions";

const REASONS = [
  "harassment",
  "spam",
  "inappropriate",
  "dating_or_solicitation",
  "safety",
  "fake_profile",
  "other",
  "keyword_filter",
] as const;
type Reason = (typeof REASONS)[number];
const isReason = (value: string): value is Reason => (REASONS as readonly string[]).includes(value);
const isAction = (value: string): value is ReportAction =>
  (REPORT_ACTIONS as readonly string[]).includes(value);

/** One report: who filed it, what it points at, how old it is, and (while open) the action button. */
export async function ReportCard({
  report,
  now,
  linkedBan,
}: {
  report: ReportView;
  now: number;
  /** `app_settings.ban_linked_accounts` for admins; null for moderators, who can't read it. */
  linkedBan: boolean | null;
}) {
  const [t, tc, ta, tu, format, locale] = await Promise.all([
    getTranslations("admin.reports"),
    getTranslations("admin.common"),
    getTranslations("admin"),
    getTranslations("ui.audience"),
    getFormatter(),
    getLocale(),
  ]);
  const timing = {
    status: report.status,
    created_at: report.createdAt,
    handled_at: report.handledAt,
  };
  const state = reportSlaState(timing, now);
  const age = ageText(reportAgeMs(report.createdAt, now));
  const unknown = tc("unknownPerson");
  const nameOf = (person: { name: string | null } | null) => person?.name ?? unknown;

  const plan = report.targetPlan;
  const message = report.targetMessage;
  const target = report.targetUser;
  const offenderName = report.offender ? nameOf(report.offender) : null;
  const when = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });

  return (
    <Card
      className={state === "breached" ? "border-2 border-accent-text" : undefined}
      data-testid="report-card"
      data-report-id={report.id}
      data-status={report.status}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="neutral">
          {isReason(report.reason) ? t(`reasons.${report.reason}`) : report.reason}
        </Badge>
        <Badge tone="outline">{ta(`targetTypes.${report.targetType}`)}</Badge>
        <SlaBadge state={state} />
        <span className="text-meta text-muted">{t("filed", { age: tc(age.key, age.values) })}</span>
      </div>

      <p className="text-meta text-muted">
        {report.reporter
          ? withBdiName((name) => t("reportedBy", { name }), nameOf(report.reporter))
          : t("keywordFlag")}
      </p>

      {report.details ? (
        <div className="flex flex-col gap-1">
          <p className="text-caption text-muted">{t("details")}</p>
          <p className="text-body break-words whitespace-pre-wrap">{report.details}</p>
        </div>
      ) : null}

      <dl className="grid gap-3 sm:grid-cols-2">
        <Fact label={t("target")}>
          {report.targetType === "user" ? (
            target ? (
              <span>
                <bdi>{nameOf(target)}</bdi>
                <span className="block text-meta text-muted">
                  {t("personMeta", {
                    role: ta(`roles.${target.role}`),
                    status: ta(`statuses.${target.status}`),
                  })}
                </span>
              </span>
            ) : (
              unknown
            )
          ) : null}
          {report.targetType === "plan" ? (
            plan ? (
              <span>
                {plan.title}
                <span className="block text-meta text-muted">
                  {withBdiName(
                    (host) => t("planBy", { host }),
                    personName({
                      first_name: plan.host_first_name,
                      last_initial: plan.host_last_initial,
                    }) ?? unknown,
                  )}
                </span>
                <span className="block text-meta text-muted">
                  {t("planMeta", {
                    audience: tu(plan.audience === "mixed" ? "open" : plan.audience),
                    status: ta(`planStatus.${plan.status}`),
                  })}
                </span>
              </span>
            ) : (
              unknown
            )
          ) : null}
          {report.targetType === "message" ? (
            message ? (
              <span>
                <q className="break-words whitespace-pre-wrap">{message.body}</q>
                {plan ? (
                  <span className="block text-meta text-muted">
                    {t("messageIn", { plan: plan.title })}
                  </span>
                ) : null}
                {message.hidden ? (
                  <span className="block text-meta text-muted">{t("messageHidden")}</span>
                ) : null}
              </span>
            ) : (
              t("messageUnavailable")
            )
          ) : null}
        </Fact>
        <Fact label={t("offenderLabel")}>
          <bdi>{offenderName ?? t("noOffender")}</bdi>
        </Fact>
      </dl>

      {report.status === "open" ? (
        <div>
          <ReportActions
            reportId={report.id}
            targetType={report.targetType}
            offenderId={report.offender?.id ?? null}
            offenderName={offenderName}
            planTitle={plan?.title ?? null}
            targetGone={report.targetGone}
            copyKept={report.copyKept}
            accountDeleted={report.accountDeleted}
            contact={contactInfo(locale as Locale)}
            linkedBan={linkedBan}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-1 border-t border-line pt-3 text-meta">
          <p>
            {report.resolutionAction && isAction(report.resolutionAction)
              ? t("resolution", { action: t(`actions.${report.resolutionAction}`) })
              : null}
          </p>
          {report.resolutionNote ? (
            <p className="break-words whitespace-pre-wrap">
              {t("resolutionNote", { note: report.resolutionNote })}
            </p>
          ) : null}
          <p className="text-muted">
            {report.handledAt
              ? report.handledBy
                ? withBdiName(
                    (name) => t("handled", { when: when(report.handledAt!), name }),
                    nameOf(report.handledBy),
                  )
                : t("handledSystem", { when: when(report.handledAt) })
              : null}
          </p>
        </div>
      )}
    </Card>
  );
}
