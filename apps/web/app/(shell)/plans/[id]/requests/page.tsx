import { displayName } from "@/app/p/[id]/_lib/display";
import { getWhenFormatter } from "@/app/p/[id]/_lib/when";
import { requireOnboardedUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  approveWarning,
  decideBlock,
  declineEffect,
  isPlanFull,
  promotableFromWaitlist,
  sortByRequestedAt,
  spotsHeld,
  uuidSchema,
  type RosterCounts,
} from "@mahol/core";
import { getPlanDetail } from "@mahol/db";
import { pickMessages } from "@mahol/i18n";
import { COVER_SIZES, planCover } from "@/lib/covers/image";
import { Avatar, buttonClassName, CoverImage, SpotsMeter, ToastProvider } from "@mahol/ui";
import { Info } from "lucide-react";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { PromoteButton } from "./_components/promote-button";
import { RequestActions } from "./_components/request-actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("requests"))("title") };
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-tile bg-sand p-4 text-body text-ink">
      <Info aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** S7 Join requests: the host answers pending requests, sees who is going and who waits. */
export default async function RequestsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) notFound();

  const { user } = await requireOnboardedUser(`/plans/${id}/requests`);
  const supabase = await createSupabaseServerClient();
  const [detail, t, when, messages] = await Promise.all([
    getPlanDetail(supabase, id, { viewerId: user.id }),
    getTranslations("requests"),
    getWhenFormatter(),
    getMessages(),
  ]);
  // Not the host, or not there: the same neutral page either way.
  if (!detail?.isHost) notFound();

  const { plan } = detail;
  const now = new Date();
  const { data: category } = await supabase
    .from("categories")
    .select("slug")
    .eq("id", plan.category_id)
    .maybeSingle();
  const { cover, color } = planCover(
    {
      id: plan.id,
      categorySlug: category?.slug,
      coverPath: plan.cover_path,
      coverPreset: plan.cover_preset,
      coverColor: plan.cover_color,
    },
    COVER_SIZES.thumb,
  );
  const joiners = detail.members.filter((m) => m.role === "member");
  const pending = sortByRequestedAt(
    joiners
      .filter((m) => m.status === "requested")
      .map((m) => ({ ...m, requestedAt: m.requested_at })),
  );
  const going = joiners.filter((m) => m.status === "approved");
  const waitlisted = sortByRequestedAt(
    joiners
      .filter((m) => m.status === "waitlisted")
      .map((m) => ({ ...m, requestedAt: m.requested_at })),
  );

  const counts: RosterCounts = {
    capacity: plan.capacity,
    approved: going.length,
    requested: pending.length,
    waitlisted: waitlisted.length,
  };
  const live = plan.status === "published" || plan.status === "full";
  const timing = { status: plan.status, startsAt: plan.starts_at };
  const canApprove = decideBlock(timing, now, "approve") === null;
  const canDecline = decideBlock(timing, now, "decline") === null;
  const lastSpot = approveWarning(counts) === "last_spot";
  const promotable = promotableFromWaitlist(counts);
  const nameOf = (profile: Parameters<typeof displayName>[0]) =>
    displayName(profile) ?? t("private");

  return (
    <div className="flex flex-col gap-8 py-2 lg:grid lg:grid-cols-12 lg:gap-12 lg:py-0">
      <header className="flex flex-col gap-4 lg:sticky lg:top-24 lg:col-span-5 lg:self-start lg:rounded-card lg:border lg:border-line lg:bg-surface lg:p-6">
        <Link href="/plans" className="self-start text-meta font-medium text-ink underline">
          {t("backToPlans")}
        </Link>
        <div className="flex items-center gap-4">
          <CoverImage
            image={cover}
            color={color}
            categorySlug={category?.slug}
            sizes={COVER_SIZES.thumb}
            fallbackSize="sm"
            className="size-16 shrink-0 rounded-thumb"
          />
          <div className="flex min-w-0 flex-col gap-0.5">
            <h1 className="text-heading break-words">{plan.title}</h1>
            <p className="text-meta text-muted">
              <time dateTime={plan.starts_at}>{when.when(new Date(plan.starts_at), "short")}</time>
            </p>
          </div>
        </div>
        <SpotsMeter filled={spotsHeld(counts)} total={plan.capacity} size="lg" />
        <p className="text-body text-ink" data-testid="roster-summary">
          {t("summary", {
            approved: counts.approved,
            requested: counts.requested,
            waitlisted: counts.waitlisted,
          })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Link href={`/p/${plan.id}`} className={buttonClassName({ variant: "secondary" })}>
            {t("viewPlan")}
          </Link>
          <Link
            href={`/plans/${plan.id}/edit`}
            className={buttonClassName({ variant: "secondary" })}
          >
            {t("editPlan")}
          </Link>
        </div>
      </header>

      <div className="flex min-w-0 flex-col gap-8 lg:col-span-7">
        <NextIntlClientProvider messages={pickMessages(messages, ["ui", "requests"])}>
          <ToastProvider>
            <div className="flex flex-col gap-3">
              {plan.status === "draft" ? <Notice>{t("warnings.draft")}</Notice> : null}
              {plan.status === "cancelled" || plan.status === "completed" ? (
                <Notice>{t("warnings.notLive")}</Notice>
              ) : null}
              {live && !canApprove ? <Notice>{t("warnings.started")}</Notice> : null}
              {live && canApprove && isPlanFull(counts) ? (
                <Notice>{t("warnings.full")}</Notice>
              ) : null}
            </div>

            <section aria-labelledby="pending-heading" className="flex flex-col gap-3">
              <h2 id="pending-heading" className="text-heading">
                {t("pending.title")}
              </h2>
              {pending.length === 0 ? (
                <p className="text-body text-muted">{t("pending.empty")}</p>
              ) : (
                <>
                  {declineEffect(counts) ? (
                    <p className="text-meta text-muted">{t("warnings.declinePromotes")}</p>
                  ) : null}
                  <ul className="flex flex-col gap-3">
                    {pending.map((member) => {
                      const name = nameOf(member.profile);
                      return (
                        <li
                          key={member.id}
                          data-testid="pending-request"
                          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <PersonLine
                            userId={member.user_id}
                            name={name}
                            visible={Boolean(member.profile)}
                            detail={t("asked", {
                              when: when.when(new Date(member.requested_at), "short"),
                            })}
                          />
                          <RequestActions
                            memberId={member.id}
                            name={name}
                            canApprove={canApprove}
                            canDecline={canDecline}
                            lastSpot={lastSpot}
                          />
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </section>

            <section aria-labelledby="going-heading" className="flex flex-col gap-3">
              <h2 id="going-heading" className="text-heading">
                {t("going.title")}
              </h2>
              {going.length === 0 ? (
                <p className="text-body text-muted">{t("going.empty")}</p>
              ) : (
                <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
                  {going.map((member) => (
                    <li
                      key={member.id}
                      data-testid="going-member"
                      className="p-4"
                    >
                      <PersonLine
                        userId={member.user_id}
                        name={nameOf(member.profile)}
                        visible={Boolean(member.profile)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="waitlist-heading" className="flex flex-col gap-3">
              <h2 id="waitlist-heading" className="text-heading">
                {t("waitlist.title")}
              </h2>
              {waitlisted.length === 0 ? (
                <p className="text-body text-muted">{t("waitlist.empty")}</p>
              ) : (
                <>
                  <p className="text-meta text-muted">{t("waitlist.hint")}</p>
                  {promotable > 0 && canApprove ? (
                    <div className="flex flex-col gap-2">
                      <p className="text-body text-ink">{t("waitlist.promoteHint")}</p>
                      <PromoteButton planId={plan.id} count={promotable} />
                    </div>
                  ) : null}
                  <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
                    {waitlisted.map((member) => (
                      <li
                        key={member.id}
                        data-testid="waitlisted-member"
                        className="p-4"
                      >
                        <PersonLine
                          userId={member.user_id}
                          name={nameOf(member.profile)}
                          visible={Boolean(member.profile)}
                          detail={t("asked", {
                            when: when.when(new Date(member.requested_at), "short"),
                          })}
                        />
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </ToastProvider>
        </NextIntlClientProvider>
      </div>
    </div>
  );
}

/** A person in a list: avatar, name (a link to their profile when it is visible to the host) and a detail line. */
function PersonLine({
  userId,
  name,
  visible,
  detail,
}: {
  userId: string;
  name: string;
  visible: boolean;
  detail?: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <Avatar person={{ name }} />
      <div className="flex min-w-0 flex-col">
        {visible ? (
          <Link
            href={`/u/${userId}`}
            className="truncate text-body font-semibold text-ink underline decoration-line underline-offset-4 hover:decoration-ink"
          >
            {name}
          </Link>
        ) : (
          <span className="truncate text-body font-semibold text-ink">{name}</span>
        )}
        {detail ? <span className="text-meta text-muted">{detail}</span> : null}
      </div>
    </div>
  );
}
