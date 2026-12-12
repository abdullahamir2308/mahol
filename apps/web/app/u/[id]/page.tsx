import { loadCategories } from "@/app/(shell)/discover/_lib/data";
import { displayName, toCardAudience } from "@/app/p/[id]/_lib/display";
import { requireOnboardedUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@mahol/core";
import { getPublicProfiles, toMaholDbError } from "@mahol/db";
import { Avatar, PlanCard, VerifiedBadge } from "@mahol/ui";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

export async function generateMetadata(): Promise<Metadata> {
  // A fixed title: the page must not reveal a person's name to somebody who cannot open it.
  return { title: (await getTranslations("profile"))("title"), robots: { index: false } };
}

/** How many of their upcoming plans a profile lists. */
const PLAN_LIMIT = 5;

/**
 * S9 Profile, somebody else's, at /u/<id>. It is for signed-in members only: the database view
 * `public_profiles` answers nothing to a logged-out visitor and applies each person's privacy settings
 * for the viewer (hidden from men, photo rules). A profile that is hidden or doesn't exist is the same
 * "isn't available" page.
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

  const [t, categories, cityRes, plansRes] = await Promise.all([
    getTranslations("profile"),
    loadCategories(supabase, locale),
    profile.city_id
      ? supabase.from("cities").select("name_en, name_ur").eq("id", profile.city_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    // Plans the viewer may see (RLS applies the audience rules): a men-only plan never shows to a woman.
    supabase
      .from("plans")
      .select(
        "id, title, starts_at, status, audience, area_name, capacity, spots_taken, cost_per_person_pkr, category_id",
      )
      .eq("host_id", id)
      .in("status", ["published", "full"])
      .gt("starts_at", new Date().toISOString())
      .order("starts_at", { ascending: true })
      .limit(PLAN_LIMIT),
  ]);
  if (cityRes.error) throw toMaholDbError(cityRes.error);
  if (plansRes.error) throw toMaholDbError(plansRes.error);

  const name = displayName(profile) ?? "";
  const city = cityRes.data
    ? locale === "ur"
      ? cityRes.data.name_ur
      : cityRes.data.name_en
    : null;
  const categoryName = new Map(categories.map((c) => [c.id, c.name] as const));
  const plans = plansRes.data ?? [];

  return (
    <div className="flex flex-col gap-8 py-2">
      <section aria-label={name} className="flex items-center gap-4">
        <Avatar person={{ name }} />
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-bold break-words" data-testid="public-profile-name">
            {name}
          </h1>
          {city ? <p className="text-base text-muted">{t("city", { city })}</p> : null}
          {profile.reliability_score !== null ? (
            <p className="text-base text-muted">
              {t("reliability", { score: Math.round(Number(profile.reliability_score)) })}
            </p>
          ) : null}
          {profile.is_verified_host ? <VerifiedBadge className="self-start" /> : null}
        </div>
      </section>

      {profile.bio ? (
        <section aria-labelledby="about-heading" className="flex flex-col gap-2">
          <h2 id="about-heading" className="text-xl font-bold">
            {t("public.about")}
          </h2>
          <p className="text-base break-words whitespace-pre-line text-ink">{profile.bio}</p>
        </section>
      ) : null}

      <section aria-labelledby="plans-heading" className="flex flex-col gap-3">
        <h2 id="plans-heading" className="text-xl font-bold">
          {t("public.plans", { name })}
        </h2>
        {plans.length === 0 ? (
          <p className="text-base text-muted">{t("public.noPlans")}</p>
        ) : (
          <ul className="flex flex-col gap-4">
            {plans.map((plan) => (
              <li key={plan.id}>
                <PlanCard
                  href={`/p/${plan.id}?src=profile`}
                  linkAs={Link}
                  headingLevel={3}
                  title={plan.title}
                  startsAt={plan.starts_at}
                  area={plan.area_name ?? ""}
                  categoryLabel={categoryName.get(plan.category_id)}
                  audience={toCardAudience(plan.audience)}
                  filled={plan.spots_taken}
                  capacity={plan.capacity}
                  costPerPerson={plan.cost_per_person_pkr}
                  status={plan.status === "full" ? "full" : "open"}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
