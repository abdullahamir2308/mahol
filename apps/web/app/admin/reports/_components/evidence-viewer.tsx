"use client";

import type { EvidenceView } from "@/lib/admin/evidence";
import { Badge } from "@mahol/ui";
import { useFormatter, useTranslations } from "next-intl";
import { isolateUserText } from "@/app/(shell)/notifications/_lib/view";

/**
 * A kept copy of reported content: a plan or profile as it was when it was reported ("Edited after the
 * report" when it says something else now), or something whose original is gone. The label says when the person deleted their
 * account (nobody is left to warn or suspend; "ban" blocks the number); the last line says when the copy
 * itself is deleted, so a moderator knows how long there is to decide.
 */
export function EvidenceViewer({ evidence }: { evidence: EvidenceView }) {
  const t = useTranslations("admin.reports.evidence");
  const format = useFormatter();
  const when = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });

  return (
    <section
      aria-labelledby="evidence-heading"
      className="flex flex-col gap-2 rounded-card border border-line bg-sand p-3"
      data-testid="evidence"
      data-account-deleted={evidence.accountDeleted ? "true" : "false"}
      data-can-ban={evidence.canBan ? "true" : "false"}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="evidence-heading" className="text-card-title">
          {t("title")}
        </h3>
        {evidence.accountDeleted ? (
          <Badge tone="outline" data-testid="account-deleted-label">
            {t("accountDeleted")}
          </Badge>
        ) : null}
        {evidence.changedSinceReport ? (
          <Badge tone="outline" data-testid="evidence-changed-label">
            {t("changed")}
          </Badge>
        ) : null}
      </div>
      {evidence.asReported ? (
        <p className="text-meta text-muted" data-testid="evidence-as-reported">
          {t(evidence.changedSinceReport ? "changedHint" : "asReported")}
        </p>
      ) : null}
      {evidence.accountDeleted ? (
        <p className="text-meta text-muted">{t("accountDeletedHint")}</p>
      ) : null}
      <dl className="flex flex-col gap-2">
        {evidence.firstName ? (
          <Row label={t("firstName")}>
            <bdi>{isolateUserText(evidence.firstName)}</bdi>
          </Row>
        ) : null}
        {evidence.messageBody ? (
          <Row label={t("message")}>
            <q className="break-words whitespace-pre-wrap">{evidence.messageBody}</q>
          </Row>
        ) : null}
        {evidence.planTitle ? (
          <Row label={t("planTitle")}>
            <span className="break-words">{evidence.planTitle}</span>
          </Row>
        ) : null}
        {evidence.planDescription ? (
          <Row label={t("planDescription")}>
            <span className="break-words whitespace-pre-wrap">{evidence.planDescription}</span>
          </Row>
        ) : null}
        {evidence.planAreaName ? (
          <Row label={t("planArea")}>
            <span className="break-words">{evidence.planAreaName}</span>
          </Row>
        ) : null}
        {evidence.planCostNote ? (
          <Row label={t("planCostNote")}>
            <span className="break-words">{evidence.planCostNote}</span>
          </Row>
        ) : null}
        {evidence.planCoverUrl ? (
          <Row label={t("planPhoto")}>
            {/* The kept file itself, not an optimised copy that a cache would hold on to. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={evidence.planCoverUrl}
              alt={t("planPhotoAlt")}
              className="aspect-[4/3] w-full max-w-xs rounded-card object-cover"
              data-testid="evidence-photo"
            />
          </Row>
        ) : null}
        {evidence.profileBio ? (
          <Row label={t("bio")}>
            <span className="break-words whitespace-pre-wrap">{evidence.profileBio}</span>
          </Row>
        ) : null}
      </dl>
      <ul className="text-meta text-muted">
        {evidence.contentCreatedAt ? (
          <li>
            {t(evidence.messageBody ? "sent" : "created", {
              date: when(evidence.contentCreatedAt),
            })}
          </li>
        ) : null}
        {evidence.planStartsAt ? (
          <li>{t("planStarts", { date: when(evidence.planStartsAt) })}</li>
        ) : null}
        {/* The copy is taken the moment the account (or the content) goes, so this is the deletion date. */}
        <li data-testid="evidence-saved">
          {evidence.accountDeleted
            ? t("deletedOn", { date: when(evidence.capturedAt) })
            : t("saved", { date: when(evidence.capturedAt) })}
        </li>
        <li data-testid="evidence-expires">{t("deleteBy", { date: when(evidence.expiresAt) })}</li>
      </ul>
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-caption text-muted">{label}</dt>
      <dd className="text-body">{children}</dd>
    </div>
  );
}
