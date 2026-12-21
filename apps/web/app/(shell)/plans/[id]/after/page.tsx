import { getWhenFormatter } from "@/app/p/[id]/_lib/when";
import { requireOnboardedUser } from "@/lib/auth";
import { COVER_SIZES, planCover } from "@/lib/covers/image";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@mahol/core";
import { pickMessages } from "@mahol/i18n";
import { Avatar, buttonClassName, CoverImage, LockedCard, ToastProvider } from "@mahol/ui";
import { Info, Star } from "lucide-react";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getFormatter, getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AttendanceForm } from "./_components/attendance-form";
import { CrewCard } from "./_components/crew-card";
import { FollowButton } from "./_components/follow-button";
import { RateForm } from "./_components/rate-form";
import { loadAfterPlan } from "./_lib/load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("after.page"))("title"), robots: { index: false } };
}

function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-tile bg-sand p-4 text-ink">
      <Info aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      <div className="flex flex-col gap-0.5">
        <p className="text-body font-semibold">{title}</p>
        {children ? <p className="text-meta text-muted">{children}</p> : null}
      </div>
    </div>
  );
}

function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="text-heading">
          {title}
        </h2>
        {description ? <p className="text-meta text-muted">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * S12 After the plan, at /plans/<id>/after. For the host: who came, how people rated it, and a crew.
 * For members: rate the plan, follow the people they met, and a crew. Only the host and approved
 * members open it; anyone else sees the same "isn't available" page as for a plan that doesn't exist.
 * What is offered follows the plan's day: attendance from the start, ratings from the end, both for
 * 14 days (the database enforces the same windows).
 */
export default async function AfterPlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) notFound();

  const { user } = await requireOnboardedUser(`/plans/${id}/after`);
  const supabase = await createSupabaseServerClient();
  const [data, t, when, format, messages] = await Promise.all([
    loadAfterPlan(supabase, user.id, id),
    getTranslations("after"),
    getWhenFormatter(),
    getFormatter(),
    getMessages(),
  ]);
  if (data.kind === "unavailable") notFound();

  const { plan, role, phase, summary } = data;
  const cancelled = plan.status === "cancelled";
  const started = phase !== "upcoming";
  const open = !cancelled && (phase === "in_progress" || phase === "ended");
  const over = !cancelled && (phase === "ended" || phase === "closed");
  const { cover, color } = planCover(
    {
      id: plan.id,
      categorySlug: plan.categorySlug,
      coverPath: plan.coverPath,
      coverPreset: plan.coverPreset,
      coverColor: plan.coverColor,
    },
    COVER_SIZES.thumb,
  );

  return (
    <div className="flex flex-col gap-8 py-2 lg:grid lg:grid-cols-12 lg:gap-12 lg:py-0">
      <header className="flex flex-col gap-4 lg:sticky lg:top-24 lg:col-span-5 lg:self-start lg:rounded-card lg:border lg:border-line lg:bg-surface lg:p-6">
        <Link
          href={`/p/${plan.id}`}
          className="self-start text-meta font-medium text-ink underline"
        >
          {t("page.back")}
        </Link>
        <div className="flex items-center gap-4">
          <CoverImage
            image={cover}
            color={color}
            categorySlug={plan.categorySlug ?? undefined}
            sizes={COVER_SIZES.thumb}
            fallbackSize="sm"
            className="size-16 shrink-0 rounded-thumb"
          />
          <div className="flex min-w-0 flex-col gap-0.5">
            <h1 className="text-heading break-words">{plan.title}</h1>
            <p className="text-meta text-muted">
              <time dateTime={plan.startsAt}>{when.when(new Date(plan.startsAt), "short")}</time>
            </p>
          </div>
        </div>
        {role === "host" ? (
          <Link
            href={`/plans/${plan.id}/requests`}
            className={buttonClassName({ variant: "secondary", className: "self-start" })}
          >
            {t("page.viewPlan")}
          </Link>
        ) : null}
      </header>

      <div className="flex min-w-0 flex-col gap-8 lg:col-span-7">
        <NextIntlClientProvider messages={pickMessages(messages, ["ui", "after"])}>
          <ToastProvider>
            {cancelled ? (
              <Notice title={t("page.cancelledTitle")}>{t("page.cancelledDescription")}</Notice>
            ) : null}
            {!cancelled && phase === "upcoming" ? (
              <Notice title={t("page.notStartedTitle")}>{t("page.notStartedDescription")}</Notice>
            ) : null}
            {!cancelled && phase === "closed" ? (
              <Notice title={t("page.closedTitle")}>{t("page.closedDescription")}</Notice>
            ) : null}

            {role === "host" && open ? (
              <Section
                id="attendance-heading"
                title={t("attendance.title")}
                description={t("attendance.description")}
              >
                <AttendanceForm planId={plan.id} attendees={data.attendees} />
              </Section>
            ) : null}

            {role === "member" && !cancelled && started ? (
              <Section
                id="rate-heading"
                title={t("rate.title")}
                description={t("rate.description")}
              >
                {data.myAttended === false ? (
                  <LockedCard
                    title={t("rate.notEligibleTitle")}
                    description={t("rate.notEligibleDescription")}
                  />
                ) : phase === "ended" ? (
                  <RateForm planId={plan.id} initial={data.myRating} />
                ) : (
                  <LockedCard
                    title={t("rate.notOpenTitle")}
                    description={t("rate.notOpenDescription")}
                  />
                )}
              </Section>
            ) : null}

            {role === "host" && summary && over ? (
              <Section id="summary-heading" title={t("summary.title")}>
                <div
                  className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4"
                  data-testid="rating-summary"
                >
                  <p className="text-body font-semibold text-ink">
                    {t("summary.count", { count: summary.count })}
                  </p>
                  {summary.average !== null ? (
                    <p className="flex items-center gap-2 text-meta text-muted">
                      <Star aria-hidden="true" className="size-4 fill-ink text-ink" />
                      {t("summary.average", {
                        score: format.number(summary.average, { maximumFractionDigits: 1 }),
                      })}
                    </p>
                  ) : null}
                  {summary.comments.length > 0 ? (
                    <div className="flex flex-col gap-2">
                      <h3 className="text-meta font-semibold text-ink">
                        {t("summary.commentsTitle")}
                      </h3>
                      <ul className="flex flex-col gap-2">
                        {summary.comments.map((comment, index) => (
                          <li
                            key={index}
                            className="rounded-tile bg-sand p-3 text-meta break-words whitespace-pre-line text-ink"
                          >
                            {comment}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              </Section>
            ) : null}

            {over && data.people.length > 0 ? (
              <Section
                id="people-heading"
                title={t("people.title")}
                description={t("people.description")}
              >
                <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
                  {data.people.map((person) => (
                    <li
                      key={person.userId}
                      data-testid="person-met"
                      className="flex items-center justify-between gap-3 p-4"
                    >
                      <Link
                        href={`/u/${person.userId}`}
                        className="flex min-w-0 items-center gap-3 text-ink"
                      >
                        <Avatar person={{ name: person.name }} />
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate text-body font-semibold underline decoration-line underline-offset-4">
                            <bdi>{person.name}</bdi>
                          </span>
                          {person.isHost ? (
                            <span className="text-meta text-muted">{t("people.host")}</span>
                          ) : null}
                        </span>
                      </Link>
                      <FollowButton
                        userId={person.userId}
                        name={person.name}
                        initialFollowing={person.following}
                      />
                    </li>
                  ))}
                </ul>
              </Section>
            ) : null}

            {over && data.myAttended !== false ? (
              <Section id="crew-heading" title={t("crew.title")}>
                <CrewCard planId={plan.id} planTitle={plan.title} crew={data.crew} />
              </Section>
            ) : null}
          </ToastProvider>
        </NextIntlClientProvider>
      </div>
    </div>
  );
}
