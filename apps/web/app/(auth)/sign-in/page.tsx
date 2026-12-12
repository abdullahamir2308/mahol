import { pickMessages } from "@mahol/i18n";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { getSessionUser } from "../../../lib/auth";
import { continuePath, safeNextPath } from "../../../lib/auth-paths";
import { isFeatureEnabled } from "../../../lib/flags";
import { loadPhoneCountries } from "../../../lib/phone-countries";
import { createSupabaseServerClient } from "../../../lib/supabase/server";
import { AuthFrame } from "../_components/auth-frame";
import { SignInForm } from "./sign-in-form";

/**
 * Visitors have no stable id before signing in, so the gate is evaluated for one fixed id (the flag
 * is on/off per environment in Phase 1). No `$feature_flag_called` events are sent for it.
 */
const SIGNUP_GATE_DISTINCT_ID = "signup-gate";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("auth.signIn"))("title") };
}

/** S2 sign-in: phone (enabled countries; +92 only today) -> SMS code. `?next=` (relative paths only) is where to return after. */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next: rawNext } = await searchParams;
  const next = safeNextPath(Array.isArray(rawNext) ? rawNext[0] : rawNext);

  // Already signed in: skip straight to onboarding or the destination.
  if (await getSessionUser()) redirect(continuePath(next));

  // Invite-only unless `public_signup` is on: existing accounts can always sign in. This only
  // shapes the UI; the database hook is the real gate (both must be on to open sign-up).
  // Fails closed (false) when PostHog is missing or slow.
  // Which countries can sign in is database config (allowed_phone_countries); Pakistan if unknown.
  const [messages, locale, allowSignup, countries] = await Promise.all([
    getMessages(),
    getLocale(),
    isFeatureEnabled("public_signup", SIGNUP_GATE_DISTINCT_ID, { sendEvents: false }),
    createSupabaseServerClient().then(loadPhoneCountries),
  ]);
  return (
    <AuthFrame>
      <NextIntlClientProvider messages={pickMessages(messages, ["ui", "auth", "brand"])}>
        <SignInForm next={next} locale={locale} allowSignup={allowSignup} countries={countries} />
      </NextIntlClientProvider>
    </AuthFrame>
  );
}
