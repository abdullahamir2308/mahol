import { requireUser } from "@/lib/auth";
import {
  ACCOUNT_DELETED_PATH,
  accountStatusPath,
  consentPath,
  safeNextPath,
} from "@/lib/auth-paths";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { accountGateRoute } from "@mahol/core";
import { getMyAccountStatus } from "@mahol/db";
import type { Locale } from "@mahol/i18n";
import { CircleSlash, CirclePause } from "lucide-react";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { LegalLinks } from "../../(legal)/_components/legal-links";
import { AuthFrame } from "../_components/auth-frame";
import { AccountExit } from "./_components/account-exit";
import { CONTACT_MARKER, ContactText } from "./_components/contact-address";
import { contactInfo } from "./_lib/contact";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("accountStatus"))("pageTitle"), robots: { index: false } };
}

/**
 * What a suspended or banned person sees after signing in (Phase 2.5, G4; wording: docs/phases/
 * phase-2.5.md 5A.3). No reason, no note, nothing about a report: only that the account is paused or
 * closed and where to ask for a review. They can still sign out, download their data and delete the
 * account. The status is read from the database on every visit (never from the routing hint), and
 * anyone who is active again is sent on to where they were heading.
 */
export default async function AccountStatusPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next: rawNext } = await searchParams;
  const next = safeNextPath(Array.isArray(rawNext) ? rawNext[0] : rawNext);
  await requireUser(accountStatusPath(next));

  const status = await getMyAccountStatus(await createSupabaseServerClient());
  const route = accountGateRoute(status);
  if (route === "account-deleted") redirect(ACCOUNT_DELETED_PATH);
  if (route !== "account-status") redirect(route === "consent" ? consentPath(next) : next);

  const paused = status.status === "suspended";
  const key = paused ? "suspended" : "banned";
  const [t, tBrand, locale] = await Promise.all([
    getTranslations("accountStatus"),
    getTranslations("brand"),
    getLocale(),
  ]);
  const Icon = paused ? CirclePause : CircleSlash;

  return (
    <AuthFrame>
      <div className="flex flex-col gap-6" data-testid="account-status" data-status={status.status}>
        <div className="flex flex-col gap-3">
          <span
            aria-hidden="true"
            className="flex size-12 items-center justify-center rounded-pill bg-sand text-ink"
          >
            <Icon className="size-6" />
          </span>
          <h1 className="text-title">{t(`${key}.title`)}</h1>
          <p className="text-body text-muted" data-testid="account-status-body">
            <ContactText
              text={t(`${key}.body`, { brand: tBrand("name"), contact: CONTACT_MARKER })}
              contact={contactInfo(locale as Locale)}
            />
          </p>
        </div>
        <AccountExit heading={t("rights.heading")} body={t("rights.body")} />
        <LegalLinks />
      </div>
    </AuthFrame>
  );
}
