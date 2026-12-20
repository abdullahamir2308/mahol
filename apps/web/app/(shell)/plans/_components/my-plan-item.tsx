import { toCardAudience } from "@/app/p/[id]/_lib/display";
import { COVER_SIZES, planCover } from "@/lib/covers/image";
import { isLateCancellation, isPastPlan, type MembershipStatus } from "@mahol/core";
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
  category,
  now,
}: {
  plan: MyPlan;
  tab: MyPlanTab;
  membership: MembershipStatus;
  pending: number;
  category: { name: string; slug: string } | undefined;
  now: Date;
}) {
  const t = useTranslations("myPlans.card");
  const tAfter = useTranslations("after.entry");
  const isDraft = plan.status === "draft";
  const live = !isDraft && plan.status !== "cancelled" && plan.status !== "completed";
  const status = cardStatus(plan, now);
  const { cover, color } = planCover(
    {
      id: plan.id,
      categorySlug: category?.slug,
      coverPath: plan.coverPath,
      coverPreset: plan.coverPreset,
      coverColor: plan.coverColor,
    },
    COVER_SIZES.thumb,
  );
  // The viewer's relation to the plan, in words (design.md 2.7.6 S8).
  const pill: { label: string; tone: "ink" | "accent" | "neutral" } | undefined = isDraft
    ? { label: t("draft"), tone: "accent" }
    : status === "past" || status === "cancelled"
      ? undefined
      : tab === "hosting"
        ? { label: t("status.hosting"), tone: "ink" }
        : tab === "going"
          ? membership === "approved"
            ? { label: t("status.approved"), tone: "ink" }
            : membership === "waitlisted"
              ? { label: t("status.waitlisted"), tone: "neutral" }
              : { label: t("status.requested"), tone: "accent" }
          : undefined;

  return (
    <li className="flex flex-col gap-2">
      <PlanCard
        variant="row"
        // A draft is not public yet, so its card leads to the editor.
        href={isDraft ? `/plans/${plan.id}/edit` : `/p/${plan.id}?src=my_plans`}
        linkAs={Link}
        headingLevel={2}
        title={plan.title}
        startsAt={plan.startsAt}
        area={plan.areaName ?? ""}
        categoryLabel={category?.name}
        categorySlug={category?.slug}
        audience={toCardAudience(plan.audience)}
        filled={plan.spotsTaken}
        capacity={plan.capacity}
        costPerPerson={plan.costPerPersonPkr}
        status={status}
        statusPill={pill}
        cover={cover}
        coverColor={color}
        sizes={COVER_SIZES.thumb}
        actions={
          <div className="flex flex-wrap items-center gap-2">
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
              {tab === "past" && !isDraft && plan.status !== "cancelled" ? (
                <Link
                  href={`/plans/${plan.id}/after`}
                  className={buttonClassName({ variant: "secondary" })}
                  data-testid="after-link"
                >
                  {tAfter("myPlans")}
                </Link>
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
        }
      />
    </li>
  );
}
