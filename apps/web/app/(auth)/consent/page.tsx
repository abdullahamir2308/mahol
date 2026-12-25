import { getMyProfile, requireUser } from "@/lib/auth";
import {
  ACCOUNT_DELETED_PATH,
  accountStatusPath,
  consentPath,
  onboardingPath,
  safeNextPath,
} from "@/lib/auth-paths";
import { isProfileOnboarded } from "@/lib/auth-profile";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { accountGateRoute, type ProfileLocale } from "@mahol/core";
import { getMyAccountStatus } from "@mahol/db";
import { pickMessages } from "@mahol/i18n";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { LegalLinks } from "../../(legal)/_components/legal-links";
import { AuthFrame } from "../_components/auth-frame";
import { AccountExit } from "../account-status/_components/account-exit";
import { ConsentForm } from "./consent-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("consent"))("title"), robots: { index: false } };
}

/**
 * The one-time acceptance screen (Phase 2.5, G4): accounts that existed before the terms did, and
 * everyone when the terms change in a way that matters. It sits in front of every signed-in page and
 * keeps the page they were heading to (`?next=`, e.g. a plan from WhatsApp). New accounts accept
 * inside onboarding instead. Sign out, download my data and delete account work without accepting.
 * The status is read from the database on every visit, never from the routing hint.
 */
export default async function ConsentPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next: rawNext } = await searchParams;
  const next = safeNextPath(Array.isArray(rawNext) ? rawNext[0] : rawNext);
  await requireUser(consentPath(next));

  const status = await getMyAccountStatus(await createSupabaseServerClient());
  const route = accountGateRoute(status);
  if (route === "account-status") redirect(accountStatusPath(next));
  if (route === "account-deleted") redirect(ACCOUNT_DELETED_PATH);
  if (route === "ok") redirect(next);
  // Not onboarded yet: the onboarding form carries the same box, so go there (no loop: it never sends them back here).
  if (!isProfileOnboarded(await getMyProfile())) redirect(onboardingPath(next));

  const [t, tBrand, locale, messages] = await Promise.all([
    getTranslations("consent"),
    getTranslations("brand"),
    getLocale(),
    getMessages(),
  ]);

  return (
    <AuthFrame>
      <div className="flex flex-col gap-6" data-testid="consent">
        <div className="flex flex-col gap-2">
          <h1 className="text-title">{t("title")}</h1>
          <p className="text-body text-muted">{t("intro", { brand: tBrand("name") })}</p>
        </div>
        <NextIntlClientProvider messages={pickMessages(messages, ["ui", "consent", "brand"])}>
          <ConsentForm next={next} version={status.legalVersion} locale={locale as ProfileLocale} />
        </NextIntlClientProvider>
        <LegalLinks />
        <AccountExit heading={t("leave.heading")} body={t("leave.body")} />
      </div>
    </AuthFrame>
  );
}
