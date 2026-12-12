import { listPublicPlanPreviews, type PublicPlanFull } from "@mahol/db";
import {
  buttonClassName,
  CoverImage,
  DotMotif,
  Mark,
  PlanCard,
  type CoverSource,
  type DotMotifStep,
} from "@mahol/ui";
import { ShieldCheck } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getMyProfile, getSessionUser } from "../lib/auth";
import { DEFAULT_NEXT_PATH, ONBOARDING_PATH, SIGN_IN_PATH } from "../lib/auth-paths";
import { isProfileOnboarded } from "../lib/auth-profile";
import { COVER_SIZES, coverSource, planCover } from "../lib/covers/image";
import { libraryPhoto } from "../lib/covers/resolve";
import { createSupabaseServerClient } from "../lib/supabase/server";
import { LanguageSwitcher } from "./(shell)/_components/language-switcher";

/** Cards in "Happening soon"; the first four covers also make the mosaic. */
const PREVIEW_COUNT = 6;
const MOSAIC_COUNT = 4;
/** Curated photos that fill the mosaic when there are fewer live plans than tiles. */
const MOSAIC_FALLBACK = ["sports/2", "travel-trips/1", "gaming-esports/3", "bikes-cars/2"] as const;
const STEPS: readonly DotMotifStep[] = ["find", "request", "show"];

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

function coverOf(plan: PublicPlanFull, sizes: string) {
  return planCover(
    {
      id: plan.id,
      categorySlug: plan.category_slug,
      coverPath: plan.cover_path,
      coverPreset: plan.cover_preset,
      coverColor: plan.cover_color,
    },
    sizes,
  );
}

const MOSAIC_SIZES = "(min-width: 1024px) 280px, 62vw";

/**
 * S1 landing (logged out, design.md 2.7.6): editorial headline with a photo mosaic of live plans,
 * "Join with phone", the next family plans as a carousel, how it works in three steps, the safety
 * promise, and a final call to action. Signed-in users go to Discover (or onboarding).
 */
export default async function Home() {
  if (await getSessionUser()) {
    redirect(isProfileOnboarded(await getMyProfile()) ? DEFAULT_NEXT_PATH : ONBOARDING_PATH);
  }

  const [locale, t, brand, shell, previews] = await Promise.all([
    getLocale(),
    getTranslations("landing"),
    getTranslations("brand"),
    getTranslations("shell"),
    loadPreviews(),
  ]);
  const urdu = locale === "ur";
  const brandName = brand("name");

  // Distinct photos only: two plans on the same automatic cover would repeat in the collage.
  const mosaic: { key: string; cover: CoverSource | null; color: string | null; slug: string }[] =
    [];
  const seen = new Set<string>();
  for (const plan of previews) {
    if (mosaic.length >= MOSAIC_COUNT) break;
    const { cover, color } = coverOf(plan, MOSAIC_SIZES);
    if (!cover || seen.has(cover.src)) continue;
    seen.add(cover.src);
    mosaic.push({ key: plan.id, cover, color, slug: plan.category_slug });
  }
  for (const id of MOSAIC_FALLBACK) {
    if (mosaic.length >= MOSAIC_COUNT) break;
    const photo = libraryPhoto(id);
    if (!photo) continue;
    const [slug] = id.split("/");
    mosaic.push({
      key: id,
      cover: coverSource(
        {
          kind: "library",
          slug: slug!,
          n: photo.n,
          color: photo.color,
          alt: photo.alt,
          auto: false,
        },
        MOSAIC_SIZES,
      ),
      color: photo.color,
      slug: slug!,
    });
  }

  const cta = (
    <Link href={SIGN_IN_PATH} className={buttonClassName({ size: "lg" })}>
      {t("cta")}
    </Link>
  );

  return (
    <div className="flex min-h-dvh w-full flex-col">
      <header className="mx-auto flex w-full max-w-[75rem] items-center justify-between px-4 py-2 lg:px-8 lg:py-4">
        <Link
          href="/"
          aria-label={shell("homeLabel", { brand: brandName })}
          className="flex min-h-11 items-center gap-2 rounded-pill"
        >
          <Mark size={28} />
          <span aria-hidden="true" className="text-heading">
            {brandName}
          </span>
        </Link>
        <LanguageSwitcher />
      </header>

      <main id="main" className="flex flex-1 flex-col gap-16 pb-16 lg:gap-24 lg:pb-24">
        <section className="mx-auto grid w-full max-w-[75rem] items-center gap-8 px-4 pt-4 lg:grid-cols-12 lg:gap-12 lg:px-8 lg:pt-10">
          <div className="flex flex-col items-start gap-5 lg:col-span-6">
            <p className="text-meta font-medium text-accent-text">{brand("tagline")}</p>
            <h1 className="text-display text-balance">{t("title")}</h1>
            <p className="max-w-[34rem] text-body text-muted lg:text-heading lg:font-normal">
              {t("description")}
            </p>
            <div className="flex flex-col items-start gap-2">
              {cta}
              <p className="text-meta text-muted">{t("ctaHint")}</p>
            </div>
          </div>

          {/* Photo mosaic: a swipeable strip on mobile, a staggered 2x2 collage on desktop. Decorative. */}
          <ul
            aria-hidden="true"
            className="rail -mx-4 px-4 lg:col-span-6 lg:mx-0 lg:grid lg:grid-cols-2 lg:gap-4 lg:overflow-visible lg:px-0"
          >
            {mosaic.map((tile, i) => (
              <li
                key={tile.key}
                className={`w-[62%] shrink-0 snap-start sm:w-[40%] lg:w-auto ${i % 2 === 1 ? "lg:translate-y-8" : ""}`}
              >
                <CoverImage
                  image={tile.cover}
                  color={tile.color}
                  categorySlug={tile.slug}
                  sizes={MOSAIC_SIZES}
                  priority={i === 0}
                  className="aspect-[4/5] rounded-card lg:aspect-[4/3]"
                />
              </li>
            ))}
          </ul>
        </section>

        <section
          aria-labelledby="previews-title"
          className="mx-auto flex w-full max-w-[75rem] flex-col gap-4 px-4 lg:px-8"
        >
          <h2 id="previews-title" className="text-title">
            {t("previewsTitle")}
          </h2>
          {previews.length > 0 ? (
            <ul className="rail -mx-4 px-4 lg:mx-0 lg:grid lg:grid-cols-3 lg:gap-6 lg:overflow-visible lg:px-0">
              {previews.map((plan) => {
                const { cover, color } = coverOf(plan, COVER_SIZES.card);
                return (
                  <li key={plan.id} className="w-[80%] shrink-0 snap-start sm:w-[45%] lg:w-auto">
                    <PlanCard
                      title={plan.title}
                      startsAt={plan.starts_at}
                      area={plan.area_name ?? (urdu ? plan.city_name_ur : plan.city_name_en)}
                      city={urdu ? plan.city_name_ur : plan.city_name_en}
                      categoryLabel={urdu ? plan.category_name_ur : plan.category_name_en}
                      categorySlug={plan.category_slug}
                      audience="family"
                      filled={Math.max(0, plan.capacity - plan.spots_left)}
                      capacity={plan.capacity}
                      costPerPerson={plan.cost_per_person_pkr}
                      cover={cover}
                      coverColor={color}
                      sizes={COVER_SIZES.card}
                      href={`/p/${plan.id}`}
                      linkAs={Link}
                    />
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-body text-muted">{t("previewsEmpty")}</p>
          )}
        </section>

        <section
          aria-labelledby="how-title"
          className="mx-auto flex w-full max-w-[75rem] flex-col gap-6 px-4 lg:px-8"
        >
          <h2 id="how-title" className="text-title">
            {t("how.title")}
          </h2>
          <ol className="grid gap-4 sm:grid-cols-3 lg:gap-6">
            {STEPS.map((step, i) => (
              <li
                key={step}
                className="flex items-start gap-4 rounded-card border border-line bg-surface p-5 sm:flex-col sm:p-6"
              >
                <DotMotif step={step} size={88} className="size-16 sm:size-[88px]" />
                <div className="flex flex-col gap-1">
                  <p className="text-meta font-medium text-muted num">
                    {t("how.stepNumber", { number: i + 1 })}
                  </p>
                  <h3 className="text-heading">{t(`how.${step}.title`)}</h3>
                  <p className="text-body text-muted">{t(`how.${step}.body`)}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="safety-title" className="px-4 lg:px-8">
          <div className="mx-auto flex w-full max-w-[75rem] flex-col items-start gap-3 rounded-hero bg-sand p-6 sm:flex-row sm:items-center sm:gap-5 lg:p-10">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-pill bg-surface">
              <ShieldCheck aria-hidden="true" className="size-6 text-ink" />
            </span>
            <div className="flex flex-col gap-1">
              <h2 id="safety-title" className="text-heading">
                {t("safetyTitle")}
              </h2>
              <p className="text-body text-muted">{t("safety")}</p>
            </div>
          </div>
        </section>

        <section
          aria-labelledby="final-title"
          className="mx-auto flex w-full max-w-[40rem] flex-col items-center gap-5 px-4 text-center"
        >
          <Mark size={56} />
          <h2 id="final-title" className="text-title text-balance">
            {t("finalTitle")}
          </h2>
          {cta}
          <p className="text-meta text-muted">{t("ctaHint")}</p>
        </section>
      </main>
    </div>
  );
}
