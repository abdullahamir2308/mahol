import { loadCategories } from "@/app/(shell)/discover/_lib/data";
import { displayName, toCardAudience } from "@/app/p/[id]/_lib/display";
import { withBdiName } from "@/app/p/[id]/_lib/person-name";
import { requireOnboardedUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseReliabilityBand, uuidSchema } from "@mahol/core";
import { getPublicProfiles, toMaholDbError } from "@mahol/db";
import { COVER_SIZES, planCover } from "@/lib/covers/image";
import { pickMessages } from "@mahol/i18n";
import { PlanCard, ToastProvider } from "@mahol/ui";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ProfileSafetyActions } from "@/components/safety/entry-points";
import { FollowButton } from "@/app/(shell)/plans/[id]/after/_components/follow-button";
import { ProfileHeader } from "../_components/profile-header";
import { loadFollowState } from "../_lib/follow-state";

export async function generateMetadata(): Promise<Metadata> {
  // A fixed title: the page must not reveal a person's name to somebody who cannot open it.
  return { title: (await getTranslations("profile"))("title"), robots: { index: false } };
}

/** How many of their upcoming plans a profile lists. */
const PLAN_LIMIT = 5;

/**
 * S9 Profile, somebody else's, at /u/<id>. It is for signed-in members only: the database function
 * `get_public_profiles` answers nothing to a logged-out visitor, returns only people the viewer is
 * connected to through a plan (hosts of plans they can see, fellow members, people on their own
 * plans) and applies each person's privacy settings (hidden from men, photo rules). A profile that is
 * hidden, unrelated or doesn't exist is the same "isn't available" page.
 */
export default async function PublicProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) notFound();

  const { user } = await requireOnboardedUser(`/u/${id}`);
  if (id === user.id) redirect("/profile");

  const supabase = await createSupabaseServerClient();
  const locale = await getLocale();
  const profile = (await getPublicProfiles(supabase, [id])).get(id);
  if (!profile?.first_name) notFound();

  const [t, tReliability, messages, followState, categories, cityRes, plansRes] = await Promise.all(
    [
      getTranslations("profile"),
      getTranslations("after.reliability"),
      getMessages(),
      loadFollowState(supabase, user.id, id),
      loadCategories(supabase, locale),
      profile.city_id
        ? supabase.from("cities").select("name_en, name_ur").eq("id", profile.city_id).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      // Plans the viewer may see (RLS applies the audience rules): a men-only plan never shows to a woman.
      supabase
        .from("plans")
        .select(
          "id, title, starts_at, status, audience, area_name, capacity, spots_taken, cost_per_person_pkr, category_id, cover_path, cover_preset, cover_color",
        )
        .eq("host_id", id)
        .in("status", ["published", "full"])
        .gt("starts_at", new Date().toISOString())
        .order("starts_at", { ascending: true })
        .limit(PLAN_LIMIT),
    ],
  );
  if (cityRes.error) throw toMaholDbError(cityRes.error);
  if (plansRes.error) throw toMaholDbError(plansRes.error);

  const name = displayName(profile) ?? "";
  const city = cityRes.data
    ? locale === "ur"
      ? cityRes.data.name_ur
      : cityRes.data.name_en
    : null;
  const categoryById = new Map(categories.map((c) => [c.id, c] as const));
  const plans = plansRes.data ?? [];
  const band = parseReliabilityBand(profile.reliability_band);

  return (
    <div className="flex flex-col gap-8 py-2 lg:grid lg:grid-cols-12 lg:gap-12 lg:py-0">
      <div className="flex flex-col gap-6 lg:sticky lg:top-24 lg:col-span-4 lg:self-start">
        <ProfileHeader
          name={name}
          city={city ? t("city", { city }) : null}
          // Other people see a band, never the number (docs/DECISIONS.md 2026-12-19). No band, no badge.
          reliability={
            band ? tReliability("bandLabel", { band: tReliability(`band.${band}`) }) : null
          }
          verified={Boolean(profile.is_verified_host)}
          nameTestId="public-profile-name"
        >
          {followState.canFollow ? (
            <NextIntlClientProvider messages={pickMessages(messages, ["ui", "after"])}>
              <ToastProvider>
                <FollowButton userId={id} name={name} initialFollowing={followState.following} />
              </ToastProvider>
            </NextIntlClientProvider>
          ) : null}
          <ProfileSafetyActions userId={id} />
        </ProfileHeader>
        {profile.bio ? (
          <section aria-labelledby="about-heading" className="flex flex-col gap-2">
            <h2 id="about-heading" className="text-heading">
              {t("public.about")}
            </h2>
            <p className="text-body break-words whitespace-pre-line text-ink">{profile.bio}</p>
          </section>
        ) : null}
      </div>

      <section
        aria-labelledby="plans-heading"
        className="flex min-w-0 flex-col gap-3 lg:col-span-8"
      >
        <h2 id="plans-heading" className="text-heading">
          {withBdiName((who) => t("public.plans", { name: who }), name)}
        </h2>
        {plans.length === 0 ? (
          <p className="text-body text-muted">{t("public.noPlans")}</p>
        ) : (
          // A swipeable rail on mobile, a grid on desktop (design.md 2.7.6 S9).
          <ul className="rail -mx-4 px-4 lg:mx-0 lg:grid lg:grid-cols-2 lg:gap-6 lg:overflow-visible lg:px-0">
            {plans.map((plan) => {
              const category = categoryById.get(plan.category_id);
              const { cover, color } = planCover(
                {
                  id: plan.id,
                  categorySlug: category?.slug,
                  coverPath: plan.cover_path,
                  coverPreset: plan.cover_preset,
                  coverColor: plan.cover_color,
                },
                COVER_SIZES.card,
              );
              return (
                <li key={plan.id} className="w-[18rem] shrink-0 snap-start lg:w-auto">
                  <PlanCard
                    href={`/p/${plan.id}?src=profile`}
                    linkAs={Link}
                    headingLevel={3}
                    title={plan.title}
                    startsAt={plan.starts_at}
                    area={plan.area_name ?? ""}
                    categoryLabel={category?.name}
                    categorySlug={category?.slug}
                    audience={toCardAudience(plan.audience)}
                    filled={plan.spots_taken}
                    capacity={plan.capacity}
                    costPerPerson={plan.cost_per_person_pkr}
                    status={plan.status === "full" ? "full" : "open"}
                    cover={cover}
                    coverColor={color}
                    sizes="(min-width: 1024px) 380px, 288px"
                  />
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
