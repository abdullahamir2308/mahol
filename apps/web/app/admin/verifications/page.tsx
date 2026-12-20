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

const STATUSES = [
  "pending",
  "approved",
  "rejected",
] as const satisfies readonly VerificationFilter[];
const searchSchema = z.object({ status: z.enum(STATUSES).catch("pending") });

/**
 * Host verification queue. Previews are signed URLs made for this page view only (five minutes at most)
 * and are plain <img> tags: the optimiser would copy the ID card images to a cache with a longer life.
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
            const previews = item.previews;
            const images = previews
              ? ([
                  ["front", previews.front],
                  ["back", previews.back],
                  ["selfie", previews.selfie],
                ] as const)
              : null;
            return (
              <li key={item.id}>
                <Card
                  data-testid="verification-card"
                  data-verification-id={item.id}
                  data-status={item.status}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-card-title">{item.applicant?.name ?? tc("unknownPerson")}</p>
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

                  {images ? (
                    <>
                      <ul className="grid gap-3 sm:grid-cols-3">
                        {images.map(([key, url]) => (
                          <li key={key} className="flex flex-col gap-1">
                            <p className="text-caption text-muted">{t(key)}</p>
                            {url ? (
                              // eslint-disable-next-line @next/next/no-img-element -- see the comment on this page: no image optimiser for ID documents
                              <img
                                src={url}
                                alt={t(key)}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                className="aspect-[4/3] w-full rounded-input border border-line bg-sand object-contain"
                              />
                            ) : (
                              <p className="text-meta text-muted">{t("previewUnavailable")}</p>
                            )}
                          </li>
                        ))}
                      </ul>
                      <p className="text-meta text-muted">{t("previewNote")}</p>
                    </>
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
                            ? t("decidedBy", {
                                status: t(`tabs.${item.status}`),
                                when: when(item.reviewedAt),
                                name: item.reviewer.name ?? tc("unknownPerson"),
                              })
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
