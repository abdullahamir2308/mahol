import { withBdiName } from "@/app/p/[id]/_lib/person-name";
import { requireAdminSection } from "@/lib/admin/access";
import { nowMs } from "@/lib/admin/format";
import { loadVerifications, type VerificationFilter } from "@/lib/admin/queries";
import { EmptyState } from "@mahol/ui";
import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { Card } from "../_components/card";
import { FilterLinks } from "../_components/filter-links";
import { ageText } from "../_lib/age";
import { DecisionButtons } from "./_components/decision-buttons";
import { VerificationDocumentsPanel } from "./_components/documents";

const STATUSES = [
  "pending",
  "approved",
  "rejected",
] as const satisfies readonly VerificationFilter[];
const searchSchema = z.object({ status: z.enum(STATUSES).catch("pending") });

/**
 * Host verification queue. The list shows no ID document: a moderator opens one request at a time
 * ("Show documents"), which writes an audit row and then makes signed URLs of five minutes at most.
 */
export default async function VerificationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireAdminSection("verifications");
  const raw = await searchParams;
  const { status } = searchSchema.parse({
    status: typeof raw.status === "string" ? raw.status : undefined,
  });
  const [t, tc, ta, format, items] = await Promise.all([
    getTranslations("admin.verifications"),
    getTranslations("admin.common"),
    getTranslations("admin"),
    getFormatter(),
    loadVerifications(ctx.client, status),
  ]);
  const now = nowMs();
  const when = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });

  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-title">{t("title")}</h1>
      <FilterLinks
        label={t("tabs.label")}
        items={STATUSES.map((value) => ({
          key: value,
          href:
            value === "pending" ? "/admin/verifications" : `/admin/verifications?status=${value}`,
          label: t(`tabs.${value}`),
          active: value === status,
        }))}
      />
      {items.length === 0 ? (
        <EmptyState title={t(`empty.${status}`)} headingLevel={2} />
      ) : (
        <ul className="flex flex-col gap-3" data-testid="verification-list">
          {items.map((item) => {
            const age = ageText(now - new Date(item.createdAt).getTime());
            return (
              <li key={item.id}>
                <Card
                  data-testid="verification-card"
                  data-verification-id={item.id}
                  data-status={item.status}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-card-title">
                      <bdi>{item.applicant?.name ?? tc("unknownPerson")}</bdi>
                    </p>
                    <span className="text-meta text-muted">
                      {t("submitted", { age: tc(age.key, age.values) })}
                    </span>
                  </div>
                  {item.applicant ? (
                    <p className="text-meta text-muted">
                      {ta(`roles.${item.applicant.role}`)},{" "}
                      {ta(`statuses.${item.applicant.status}`)}
                    </p>
                  ) : null}

                  {item.canViewDocuments ? (
                    <VerificationDocumentsPanel verificationId={item.id} />
                  ) : item.filesPurged ? (
                    <p className="text-meta text-muted">{t("filesPurged")}</p>
                  ) : null}

                  {item.status === "pending" ? (
                    <DecisionButtons verificationId={item.id} />
                  ) : (
                    <div className="flex flex-col gap-1 border-t border-line pt-3 text-meta">
                      {item.reviewedAt ? (
                        <p>
                          {item.reviewer
                            ? withBdiName(
                                (name) =>
                                  t("decidedBy", {
                                    status: t(`tabs.${item.status}`),
                                    when: when(item.reviewedAt!),
                                    name,
                                  }),
                                item.reviewer.name ?? tc("unknownPerson"),
                              )
                            : t("decidedBySystem", {
                                status: t(`tabs.${item.status}`),
                                when: when(item.reviewedAt),
                              })}
                        </p>
                      ) : null}
                      {item.rejectReason ? (
                        <p className="break-words whitespace-pre-wrap">
                          {t("reasonShown", { reason: item.rejectReason })}
                        </p>
                      ) : null}
                    </div>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
