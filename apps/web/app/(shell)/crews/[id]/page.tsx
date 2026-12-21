import { loadCategories } from "@/app/(shell)/discover/_lib/data";
import { toCardAudience } from "@/app/p/[id]/_lib/display";
import { requireOnboardedUser } from "@/lib/auth";
import { COVER_SIZES, planCover } from "@/lib/covers/image";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@mahol/core";
import { pickMessages } from "@mahol/i18n";
import {
  Avatar,
  Badge,
  buttonClassName,
  CategoryIconCircle,
  PlanCard,
  ToastProvider,
} from "@mahol/ui";
import { Plus } from "lucide-react";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LeaveCrewButton } from "../_components/leave-crew-button";
import { loadCrew } from "../_lib/load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("crews"))("title"), robots: { index: false } };
}

/**
 * S13 Crew page, at /crews/<id>: who is in, the crew's upcoming plans, and "Create next plan for this
 * crew". Members only: a crew that doesn't exist and a crew you aren't in are the same page.
 */
export default async function CrewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) notFound();

  const { user } = await requireOnboardedUser(`/crews/${id}`);
  const supabase = await createSupabaseServerClient();
  const locale = await getLocale();
  const crew = await loadCrew(supabase, user.id, id);
  if (!crew) notFound();

  const [t, categories, messages] = await Promise.all([
    getTranslations("crews"),
    loadCategories(supabase, locale),
    getMessages(),
  ]);
  const categoryById = new Map(categories.map((c) => [c.id, c] as const));
  const category = categoryById.get(crew.categoryId);

  return (
    <div className="flex flex-col gap-8 py-2 lg:grid lg:grid-cols-12 lg:gap-12 lg:py-0">
      <header className="flex flex-col gap-4 lg:sticky lg:top-24 lg:col-span-5 lg:self-start lg:rounded-card lg:border lg:border-line lg:bg-surface lg:p-6">
        <Link href="/crews" className="self-start text-meta font-medium text-ink underline">
          {t("page.back")}
        </Link>
        <div className="flex items-center gap-3">
          <CategoryIconCircle slug={category?.slug} />
          <div className="flex min-w-0 flex-col">
            <h1 className="text-title break-words" data-testid="crew-name">
              {crew.name}
            </h1>
            <p className="text-meta text-muted">
              {category?.name}
              {category ? " · " : null}
              {t("members", { count: crew.members.length })}
            </p>
          </div>
        </div>
        {crew.startedFrom ? (
          <p className="text-meta text-muted">
            {t("page.startedFrom", { plan: crew.startedFrom })}
          </p>
        ) : null}
        <div className="flex flex-col gap-2">
          <Link
            href={`/create?crew=${crew.id}`}
            className={buttonClassName({ size: "lg", fullWidth: true })}
            data-testid="create-next-plan"
          >
            <Plus aria-hidden="true" className="size-5" />
            {t("page.createNext")}
          </Link>
          <p className="text-meta text-muted">{t("page.createNextHint")}</p>
        </div>
      </header>

      <div className="flex min-w-0 flex-col gap-8 lg:col-span-7">
        <section aria-labelledby="crew-upcoming" className="flex flex-col gap-3">
          <h2 id="crew-upcoming" className="text-heading">
            {t("page.upcomingTitle")}
          </h2>
          {crew.upcoming.length === 0 ? (
            <p className="text-body text-muted">{t("page.noUpcoming")}</p>
          ) : (
            <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2" data-testid="crew-plans">
              {crew.upcoming.map((plan) => {
                const planCategory = categoryById.get(plan.categoryId);
                const { cover, color } = planCover(
                  {
                    id: plan.id,
                    categorySlug: planCategory?.slug,
                    coverPath: plan.coverPath,
                    coverPreset: plan.coverPreset,
                    coverColor: plan.coverColor,
                  },
                  COVER_SIZES.card,
                );
                return (
                  <li key={plan.id}>
                    <PlanCard
                      href={`/p/${plan.id}?src=crew`}
                      linkAs={Link}
                      headingLevel={3}
                      title={plan.title}
                      startsAt={plan.startsAt}
                      area={plan.areaName ?? ""}
                      categoryLabel={planCategory?.name}
                      categorySlug={planCategory?.slug}
                      audience={toCardAudience(plan.audience)}
                      filled={plan.spotsTaken}
                      capacity={plan.capacity}
                      costPerPerson={plan.costPerPersonPkr}
                      status={plan.status === "full" ? "full" : "open"}
                      cover={cover}
                      coverColor={color}
                      sizes={COVER_SIZES.card}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby="crew-members" className="flex flex-col gap-3">
          <h2 id="crew-members" className="text-heading">
            {t("page.membersTitle")}
          </h2>
          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {crew.members.map((member) => {
              const label = member.name ?? t("page.private");
              const row = (
                <>
                  <Avatar person={{ name: label }} />
                  <span className="min-w-0 flex-1 truncate text-body font-semibold text-ink">
                    <bdi>{label}</bdi>
                  </span>
                </>
              );
              return (
                <li
                  key={member.userId}
                  data-testid="crew-member"
                  className="flex items-center gap-3 p-4"
                >
                  {member.name && !member.isSelf ? (
                    <Link
                      href={`/u/${member.userId}`}
                      className="flex min-w-0 flex-1 items-center gap-3"
                    >
                      {row}
                    </Link>
                  ) : (
                    <span className="flex min-w-0 flex-1 items-center gap-3">{row}</span>
                  )}
                  {member.isSelf ? <Badge tone="outline">{t("page.you")}</Badge> : null}
                  {member.isOwner ? <Badge tone="accent">{t("page.owner")}</Badge> : null}
                </li>
              );
            })}
          </ul>
        </section>

        <NextIntlClientProvider messages={pickMessages(messages, ["ui", "crews"])}>
          <ToastProvider>
            <div className="border-t border-line pt-4">
              <LeaveCrewButton crewId={crew.id} />
            </div>
          </ToastProvider>
        </NextIntlClientProvider>
      </div>
    </div>
  );
}
