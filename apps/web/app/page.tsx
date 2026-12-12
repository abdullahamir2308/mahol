import { listPublicPlanPreviews, type PublicPlanFull } from "@mahol/db";
import { buttonClassName, PlanCard } from "@mahol/ui";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getMyProfile, getSessionUser } from "../lib/auth";
import { DEFAULT_NEXT_PATH, ONBOARDING_PATH, SIGN_IN_PATH } from "../lib/auth-paths";
import { isProfileOnboarded } from "../lib/auth-profile";
import { createSupabaseServerClient } from "../lib/supabase/server";
import { LanguageSwitcher } from "./(shell)/_components/language-switcher";

const PREVIEW_COUNT = 3;

/** The next few public family plans across live cities, soonest first. Empty on any failure. */
async function loadPreviews(): Promise<PublicPlanFull[]> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data: cities, error } = await supabase.from("cities").select("id").eq("is_live", true);
    if (error || !cities) return [];
    const lists = await Promise.all(
      cities.map((c) => listPublicPlanPreviews(supabase, c.id, PREVIEW_COUNT)),
    );
    return lists
      .flat()
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
      .slice(0, PREVIEW_COUNT);
  } catch {
    return [];
  }
}

/**
 * S1 landing (logged out): value prop, three live family-plan previews, "Join with phone".
 * Signed-in users go to Discover (or onboarding if their profile isn't finished).
 */
export default async function Home() {
  if (await getSessionUser()) {
    redirect(isProfileOnboarded(await getMyProfile()) ? DEFAULT_NEXT_PATH : ONBOARDING_PATH);
  }

  const [locale, t, brand, previews] = await Promise.all([
    getLocale(),
    getTranslations("landing"),
    getTranslations("brand"),
    loadPreviews(),
  ]);
  const urdu = locale === "ur";

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col">
      <header className="flex justify-end px-4 py-2">
        <LanguageSwitcher />
      </header>
      <main id="main" className="flex flex-1 flex-col gap-10 px-6 pb-12">
        <section className="flex flex-col items-center gap-5 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized static brand lockup (3x PNG); the image optimizer adds nothing here */}
          <img
            src={urdu ? "/brand/lockup-ur.png" : "/brand/lockup-en.png"}
            // Intrinsic sizes keep the layout from shifting: 834x271 (en) and 622x268 (ur).
            width={urdu ? 220 : 240}
            height={urdu ? 95 : 78}
            alt={brand("logoAlt", { brand: brand("name") })}
            className="h-auto max-w-full"
          />
          <p className="text-lg text-muted">{brand("tagline")}</p>
          <h1 className="text-3xl font-bold">{t("title")}</h1>
          <p className="text-base text-muted">{t("description")}</p>
          <div className="flex w-full max-w-sm flex-col gap-2">
            <Link href={SIGN_IN_PATH} className={buttonClassName({ size: "lg", fullWidth: true })}>
              {t("cta")}
            </Link>
            <p className="text-sm text-muted">{t("ctaHint")}</p>
          </div>
          <p className="text-sm text-muted">{t("safety")}</p>
        </section>

        <section aria-labelledby="previews-title" className="flex flex-col gap-4">
          <h2 id="previews-title" className="text-xl font-bold">
            {t("previewsTitle")}
          </h2>
          {previews.length > 0 ? (
            <ul className="flex flex-col gap-4">
              {previews.map((plan) => (
                <li key={plan.id}>
                  <PlanCard
                    title={plan.title}
                    startsAt={plan.starts_at}
                    area={plan.area_name ?? (urdu ? plan.city_name_ur : plan.city_name_en)}
                    city={urdu ? plan.city_name_ur : plan.city_name_en}
                    categoryLabel={urdu ? plan.category_name_ur : plan.category_name_en}
                    audience="family"
                    filled={Math.max(0, plan.capacity - plan.spots_left)}
                    capacity={plan.capacity}
                    costPerPerson={plan.cost_per_person_pkr}
                    hostFirstName={plan.host_first_name ?? undefined}
                    href={`/p/${plan.id}`}
                    linkAs={Link}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-base text-muted">{t("previewsEmpty")}</p>
          )}
        </section>
      </main>
    </div>
  );
}
