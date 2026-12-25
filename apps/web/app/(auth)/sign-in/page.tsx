import { pickMessages, type Locale } from "@mahol/i18n";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionUser } from "../../../lib/auth";
import { continuePath, safeNextPath } from "../../../lib/auth-paths";
import { SMOKE_HEADER, smokeBypassAllowed } from "../../../lib/auth-smoke";
import { turnstileSiteKey } from "../../../lib/auth-turnstile";
import { loadPhoneCountries } from "../../../lib/phone-countries";
import { createSupabaseServerClient } from "../../../lib/supabase/server";
import { AuthFrame } from "../_components/auth-frame";
import { contactInfo } from "../account-status/_lib/contact";
import { SignInForm } from "./sign-in-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("auth.signIn"))("title") };
}

/**
 * S2 sign-in: phone (enabled countries; +92 only today) -> SMS code. `?next=` (relative paths only)
 * is where to return after. Code requests go through POST /auth/otp (Turnstile + rate limits).
 */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next: rawNext } = await searchParams;
  const next = safeNextPath(Array.isArray(rawNext) ? rawNext[0] : rawNext);

  // Already signed in: skip straight to onboarding or the destination.
  if (await getSessionUser()) redirect(continuePath(next));

  // Which countries can sign in is database config (allowed_phone_countries); Pakistan if unknown.
  // The `public_signup` gate is evaluated by POST /auth/otp (W2.5), not here.
  const [messages, locale, countries, tTurnstile, requestHeaders] = await Promise.all([
    getMessages(),
    getLocale(),
    createSupabaseServerClient().then(loadPhoneCountries),
    getTranslations("safety.turnstile"),
    headers(),
  ]);
  // Staging smoke run (lib/auth-smoke.ts): no widget; the form posts without a token and the route
  // checks the same header again. Only a null site key reaches the browser, never the secret.
  const smoke = smokeBypassAllowed(requestHeaders.get(SMOKE_HEADER));
  return (
    <AuthFrame>
      <NextIntlClientProvider
        messages={pickMessages(messages, ["ui", "auth", "brand", "legalLinks"])}
      >
        <SignInForm
          next={next}
          locale={locale}
          countries={countries}
          contact={contactInfo(locale as Locale)}
          turnstile={{
            siteKey: smoke ? null : turnstileSiteKey(),
            label: tTurnstile("label"),
            failed: tTurnstile("failed"),
          }}
        />
      </NextIntlClientProvider>
    </AuthFrame>
  );
}
