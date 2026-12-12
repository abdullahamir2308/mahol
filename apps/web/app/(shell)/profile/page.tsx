import { SignOutButton } from "@/app/(auth)/_components/sign-out-button";
import { loadCities } from "@/app/(shell)/discover/_lib/data";
import { displayName } from "@/app/p/[id]/_lib/display";
import { requireOnboardedUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { toMaholDbError } from "@mahol/db";
import { pickMessages } from "@mahol/i18n";
import { Avatar, Badge, buttonClassName, VerifiedBadge, ToastProvider } from "@mahol/ui";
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
  const [t, tAuth, messages, cities, interestsRes] = await Promise.all([
    getTranslations("profile"),
    getTranslations("auth"),
    getMessages(),
    loadCities(supabase, locale),
    // RLS returns only the person's own rows, and only interests of live categories.
    supabase
      .from("user_interests")
      .select("interest:interests!inner(id, name_en, name_ur)")
      .eq("user_id", user.id),
  ]);
  if (interestsRes.error) throw toMaholDbError(interestsRes.error);

  const interests = (interestsRes.data ?? [])
    .map((row) => ({
      id: row.interest.id,
      name: locale === "ur" ? row.interest.name_ur : row.interest.name_en,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
  const name = displayName(profile) ?? "";
  const city = cities.find((c) => c.id === profile.city_id)?.name;

  return (
    <div className="flex flex-col gap-8 py-2">
      <h1 className="text-2xl font-bold">{t("title")}</h1>

      <section aria-label={name} className="flex items-center gap-4">
        <Avatar person={{ name }} />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-xl font-bold break-words" data-testid="profile-name">
            {name}
          </p>
          {city ? <p className="text-base text-muted">{t("city", { city })}</p> : null}
          {profile.reliability_score !== null ? (
            <p className="text-base text-muted">
              {t("reliability", { score: Math.round(Number(profile.reliability_score)) })}
            </p>
          ) : null}
          {profile.is_verified_host ? <VerifiedBadge className="self-start" /> : null}
        </div>
      </section>

      <section aria-labelledby="interests-heading" className="flex flex-col gap-3">
        <h2 id="interests-heading" className="text-xl font-bold">
          {t("interests")}
        </h2>
        {interests.length === 0 ? (
          <p className="text-base text-muted">{t("noInterests")}</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {interests.map((interest) => (
              <li key={interest.id}>
                <Badge tone="outline">{interest.name}</Badge>
              </li>
            ))}
          </ul>
        )}
      </section>

      <NextIntlClientProvider
        messages={pickMessages(messages, ["ui", "profile", "onboarding", "locale"])}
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
            cities={cities.map((c) => ({ value: c.id, label: c.name }))}
            gender={profile.gender ?? "male"}
          />
        </ToastProvider>
      </NextIntlClientProvider>

      <div className="flex flex-wrap gap-3 border-t border-line pt-6">
        <Link href="/plans" className={buttonClassName({ variant: "secondary" })}>
          {t("myPlans")}
        </Link>
        <SignOutButton label={tAuth("signOut")} />
      </div>
    </div>
  );
}
