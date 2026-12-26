import { getLegalVersion } from "@mahol/db";
import { pickMessages } from "@mahol/i18n";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { getMyProfile, requireUser } from "../../lib/auth";
import { onboardingPath, safeNextPath } from "../../lib/auth-paths";
import { isProfileOnboarded } from "../../lib/auth-profile";
import { createSupabaseServerClient } from "../../lib/supabase/server";
import { AuthFrame } from "../(auth)/_components/auth-frame";
import { OnboardingForm, type InterestGroup } from "./onboarding-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("onboarding"))("title") };
}

/** S3 onboarding. Signed-in users only; finished profiles skip straight to `next`. */
export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next: rawNext } = await searchParams;
  const next = safeNextPath(Array.isArray(rawNext) ? rawNext[0] : rawNext);

  const user = await requireUser(onboardingPath(next));
  const profile = await getMyProfile();
  if (isProfileOnboarded(profile)) redirect(next);

  const supabase = await createSupabaseServerClient();
  const [locale, messages, legal, citiesRes, interestsRes, mineRes] = await Promise.all([
    getLocale(),
    getMessages(),
    // The version of the terms the box below is ticked for (recorded with the profile, in one step).
    getLegalVersion(supabase),
    supabase.from("cities").select("id, name_en, name_ur").eq("is_live", true).order("name_en"),
    // RLS returns only interests of live categories (interests_select_live_category).
    supabase
      .from("interests")
      .select(
        "id, name_en, name_ur, sort, category:categories!inner(id, slug, name_en, name_ur, sort)",
      ),
    supabase.from("user_interests").select("interest_id").eq("user_id", user.id),
  ]);
  if (citiesRes.error || interestsRes.error) {
    throw new Error("Could not load onboarding options");
  }

  const ur = locale === "ur";
  const cities = citiesRes.data.map((c) => ({ value: c.id, label: ur ? c.name_ur : c.name_en }));

  const groups = new Map<string, InterestGroup & { sort: number }>();
  for (const row of [...interestsRes.data].sort((a, b) => a.sort - b.sort)) {
    const category = row.category;
    const group = groups.get(category.id) ?? {
      id: category.id,
      slug: category.slug,
      label: ur ? category.name_ur : category.name_en,
      sort: category.sort,
      options: [],
    };
    group.options.push({ value: row.id, label: ur ? row.name_ur : row.name_en });
    groups.set(category.id, group);
  }
  const interestGroups: InterestGroup[] = [...groups.values()]
    .sort((a, b) => a.sort - b.sort)
    .map(({ id, label, options }) => ({ id, label, options }));

  return (
    <AuthFrame>
      <NextIntlClientProvider
        messages={pickMessages(messages, ["ui", "onboarding", "locale", "brand", "consent"])}
      >
        <OnboardingForm
          next={next}
          legalVersion={legal.version}
          cities={cities}
          interestGroups={interestGroups}
          lockedGender={profile?.gender ?? null}
          initial={{
            firstName: profile?.first_name ?? "",
            lastInitial: profile?.last_initial ?? "",
            gender: profile?.gender ?? null,
            isAdult: profile?.is_18_confirmed ? true : null,
            cityId: profile?.city_id ?? "",
            interestIds: (mineRes.data ?? []).map((r) => r.interest_id),
            locale: profile?.locale === "ur" || profile?.locale === "en" ? profile.locale : locale,
          }}
        />
      </NextIntlClientProvider>
    </AuthFrame>
  );
}
