import { SignOutButton } from "@/app/(auth)/_components/sign-out-button";
import { loadCity } from "@/app/(shell)/discover/_lib/data";
import { displayName } from "@/app/p/[id]/_lib/display";
import { requireOnboardedUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ownReliabilityScore, parseReliabilityBand } from "@mahol/core";
import { getPublicProfiles, toMaholDbError } from "@mahol/db";
import { pickMessages } from "@mahol/i18n";
import { ProfileHeader } from "@/app/u/_components/profile-header";
import { buttonClassName, CategoryIcon, categoryTintClass, ToastProvider } from "@mahol/ui";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import { ProfileForm } from "./_components/profile-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("profile"))("title") };
}

/** S9 Profile, your own: who you are to others, your interests, and the details you can change. */
export default async function ProfilePage() {
  const { user, profile } = await requireOnboardedUser("/profile");
  const supabase = await createSupabaseServerClient();
  const locale = await getLocale();
  const [tCrews, tNotifications, tSafety] = await Promise.all([
    getTranslations("crews"),
    getTranslations("notifications"),
    getTranslations("safety"),
  ]);
  const [t, tAuth, tReliability, messages, ownCity, interestsRes, own] = await Promise.all([
    getTranslations("profile"),
    getTranslations("auth"),
    getTranslations("after.reliability"),
    getMessages(),
    profile.city_id ? loadCity(supabase, locale, { id: profile.city_id }) : null,
    // RLS returns only the person's own rows, and only interests of live categories.
    supabase
      .from("user_interests")
      .select("interest:interests!inner(id, name_en, name_ur, category:categories(slug))")
      .eq("user_id", user.id),
    // Your own row through the same function everyone else is read with: it also holds the band others see.
    getPublicProfiles(supabase, [user.id]),
  ]);
  if (interestsRes.error) throw toMaholDbError(interestsRes.error);

  const interests = (interestsRes.data ?? [])
    .map((row) => ({
      id: row.interest.id,
      name: locale === "ur" ? row.interest.name_ur : row.interest.name_en,
      slug: row.interest.category?.slug ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
  const name = displayName(profile) ?? "";
  // Also when the city is closed: people keep the city they live in.
  const city = ownCity?.name;
  // You see your own number; everyone else only ever sees the band (docs/DECISIONS.md 2026-12-19).
  const score = ownReliabilityScore(profile.reliability_score);
  const band = parseReliabilityBand(own.get(user.id)?.reliability_band);

  return (
    <div className="flex flex-col gap-8 py-2 lg:grid lg:grid-cols-12 lg:gap-x-12 lg:gap-y-6 lg:py-0">
      <h1 className="text-title lg:col-span-12">{t("title")}</h1>

      <div className="flex flex-col gap-6 lg:sticky lg:top-24 lg:col-span-4 lg:self-start">
        <ProfileHeader
          name={name}
          nameAs="p"
          nameTestId="profile-name"
          city={city ? t("city", { city }) : null}
          reliability={score !== null ? tReliability("own", { score }) : tReliability("ownNew")}
          verified={Boolean(profile.is_verified_host)}
        >
          <div className="flex flex-col gap-1 text-meta text-muted" data-testid="own-reliability">
            <p>
              {band
                ? tReliability("othersSee", { band: tReliability(`band.${band}`) })
                : tReliability("othersSeeNone")}
            </p>
            <p>{tReliability("ownHint")}</p>
          </div>
        </ProfileHeader>

        <section aria-labelledby="interests-heading" className="flex flex-col gap-3">
          <h2 id="interests-heading" className="text-heading">
            {t("interests")}
          </h2>
          {interests.length === 0 ? (
            <p className="text-body text-muted">{t("noInterests")}</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {interests.map((interest) => (
                <li
                  key={interest.id}
                  className={`inline-flex items-center gap-1.5 rounded-pill px-3 py-1.5 text-meta font-medium text-ink ${categoryTintClass(interest.slug)}`}
                >
                  <CategoryIcon slug={interest.slug} className="size-4" />
                  {interest.name}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="flex min-w-0 flex-col gap-8 lg:col-span-8">
        <NextIntlClientProvider
          messages={pickMessages(messages, ["ui", "profile", "onboarding", "locale", "cities"])}
        >
          <ToastProvider>
            <ProfileForm
              initial={{
                firstName: profile.first_name ?? "",
                lastInitial: profile.last_initial ?? "",
                cityId: profile.city_id ?? "",
                locale: profile.locale === "ur" ? "ur" : "en",
                bio: profile.bio ?? "",
              }}
              cityName={city ?? ""}
              gender={profile.gender ?? "male"}
            />
          </ToastProvider>
        </NextIntlClientProvider>

        <div className="flex flex-wrap gap-3 border-t border-line pt-6">
          <Link href="/plans" className={buttonClassName({ variant: "secondary" })}>
            {t("myPlans")}
          </Link>
          <Link href="/crews" className={buttonClassName({ variant: "secondary" })}>
            {tCrews("title")}
          </Link>
          <Link
            href="/settings/notifications"
            className={buttonClassName({ variant: "secondary" })}
          >
            {tNotifications("settingsLink")}
          </Link>
          <Link href="/settings/safety" className={buttonClassName({ variant: "secondary" })}>
            {tSafety("entry")}
          </Link>
          <SignOutButton label={tAuth("signOut")} />
        </div>
      </div>
    </div>
  );
}
