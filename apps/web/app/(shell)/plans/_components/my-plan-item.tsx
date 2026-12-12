import { displayName, toCardAudience } from "@/app/p/[id]/_lib/display";
import { isLateCancellation, isPastPlan, type MembershipStatus } from "@mahol/core";
import type { PublicProfile } from "@mahol/db";
import { Badge, buttonClassName, PlanCard, type PlanStatus } from "@mahol/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { MyPlan } from "../_lib/load";
import { DeleteDraftButton } from "./delete-draft-button";
import { LeaveButton } from "./leave-button";

export type MyPlanTab = "hosting" | "going" | "past";

function cardStatus(plan: MyPlan, now: Date): PlanStatus {
  if (plan.status === "cancelled") return "cancelled";
  if (isPastPlan(plan, now)) return "past";
  return plan.status === "full" ? "full" : "open";
}

/**
 * One plan in a "My plans" tab: the shared plan card, and what the person can do with it. A host sees
 * Edit and their waiting requests; a draft can be continued or deleted; a member can leave.
 */
export function MyPlanItem({
  plan,
  tab,
  membership,
  pending,
  host,
  categoryName,
  now,
}: {
  plan: MyPlan;
  tab: MyPlanTab;
  membership: MembershipStatus;
  pending: number;
  host: PublicProfile | undefined;
  categoryName: string | undefined;
  now: Date;
}) {
  const t = useTranslations("myPlans.card");
  const isDraft = plan.status === "draft";
  const live = !isDraft && plan.status !== "cancelled" && plan.status !== "completed";

  return (
    <li className="flex flex-col gap-2">
      <PlanCard
        // A draft is not public yet, so its card leads to the editor.
        href={isDraft ? `/plans/${plan.id}/edit` : `/p/${plan.id}?src=my_plans`}
        linkAs={Link}
        headingLevel={2}
        title={plan.title}
        startsAt={plan.startsAt}
        area={plan.areaName ?? ""}
        categoryLabel={categoryName}
        audience={toCardAudience(plan.audience)}
        filled={plan.spotsTaken}
        capacity={plan.capacity}
        costPerPerson={plan.costPerPersonPkr}
        hostFirstName={tab === "going" ? (displayName(host) ?? undefined) : undefined}
        status={cardStatus(plan, now)}
      />
      <div className="flex flex-wrap items-center gap-2">
        {isDraft ? <Badge tone="accent">{t("draft")}</Badge> : null}
        {tab === "going" ? (
          <Badge tone="neutral">
            {t(
              `status.${membership === "approved" ? "approved" : membership === "waitlisted" ? "waitlisted" : "requested"}`,
            )}
          </Badge>
        ) : null}
        {tab === "hosting" && live && plan.waitlistCount > 0 ? (
          <Badge tone="outline">{t("waitlist", { count: plan.waitlistCount })}</Badge>
        ) : null}

        <span className="ms-auto flex flex-wrap items-center gap-2">
          {tab === "hosting" && live ? (
            <Link
              href={`/plans/${plan.id}/requests`}
              className={buttonClassName({ variant: pending > 0 ? "primary" : "secondary" })}
            >
              {pending > 0 ? t("requests", { count: pending }) : t("manage")}
            </Link>
          ) : null}
          {tab === "hosting" && (live || isDraft) ? (
            <Link
              href={`/plans/${plan.id}/edit`}
              className={buttonClassName({ variant: "secondary" })}
            >
              {t("edit")}
            </Link>
          ) : null}
          {tab === "hosting" && isDraft ? (
            <DeleteDraftButton planId={plan.id} title={plan.title} />
          ) : null}
          {tab === "going" ? (
            <LeaveButton
              planId={plan.id}
              title={plan.title}
              late={isLateCancellation(plan.startsAt, now)}
            />
          ) : null}
        </span>
      </div>
    </li>
  );
}
