import { SignOutButton } from "@/app/(auth)/_components/sign-out-button";
import { pickSafetyMessages } from "@/components/safety/safety-intl";
import { requireOnboardedUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { canHideFromMen, verificationState, type PhotoVisibility } from "@mahol/core";
import { listMyBlocks, toMaholDbError } from "@mahol/db";
import { TIME_ZONE } from "@mahol/i18n";
import { Badge, buttonClassName, ToastProvider } from "@mahol/ui";
import {
  BadgeCheck,
  ChevronRight,
  Download,
  EyeOff,
  FileText,
  LogOut,
  ShieldBan,
  UserX,
} from "lucide-react";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getFormatter, getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { LegalLinks } from "../../../(legal)/_components/legal-links";
import { BlockedList } from "./_components/blocked-list";
import { DeleteAccount } from "./_components/delete-account";
import { PrivacyForm } from "./_components/privacy-form";
import { toBlockedListItems } from "./_lib/blocked";
import { EXPORT_PATH } from "./_lib/export";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("safety"))("title"), robots: { index: false } };
}

function Card({
  id,
  icon,
  title,
  description,
  children,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 lg:p-6"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-tile bg-sand text-ink"
        >
          {icon}
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={id} className="text-heading">
            {title}
          </h2>
          {description ? <p className="text-meta text-muted">{description}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

/**
 * S14 Safety and privacy (W2.5): who can see you (hide from men for women, photo visibility),
 * blocked people with unblock, the host verification status (S16), sign-out for this device
 * (which also turns push off), and the S18 data rights: download my data, delete my account (W2.8).
 * Every rule here is enforced by the database, not by this page.
 */
export default async function SafetySettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ export?: string | string[] }>;
}) {
  const exportFailed = (await searchParams).export === "failed";
  const { user, profile } = await requireOnboardedUser("/settings/safety");
  const supabase = await createSupabaseServerClient();
  const [t, tAuth, tLegal, tBrand, messages, format, blocks, verificationRes] = await Promise.all([
    getTranslations("safety"),
    getTranslations("auth"),
    getTranslations("legalLinks"),
    getTranslations("brand"),
    getMessages(),
    getFormatter(),
    // Only your own blocks (the blocked person is never told); the name follows the privacy rules.
    listMyBlocks(supabase),
    supabase
      .from("host_verifications")
      .select("status, created_at, reviewed_at, reject_reason")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (verificationRes.error) throw toMaholDbError(verificationRes.error);

  const verification = verificationState(
    Boolean(profile.is_verified_host),
    verificationRes.data ?? null,
  );
  const blocked = toBlockedListItems(blocks, (blockedAt) =>
    t("blocked.since", {
      date: format.dateTime(blockedAt, {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: TIME_ZONE,
      }),
    }),
  );
  const canHide = canHideFromMen(profile.gender);

  return (
    <div className="mx-auto flex w-full max-w-[40rem] flex-col gap-6 py-2 lg:py-0">
      <header className="flex flex-col gap-2">
        <h1 className="text-title">{t("title")}</h1>
        <p className="text-body text-muted">{t("intro")}</p>
      </header>

      <NextIntlClientProvider
        messages={pickSafetyMessages(messages, ["visibility", "blocked"]) as never}
      >
        <ToastProvider>
          <Card
            id="visibility-heading"
            icon={<EyeOff className="size-5" />}
            title={t("visibility.heading")}
          >
            <PrivacyForm
              canHide={canHide}
              initial={{
                hideFromMen: canHide && profile.hide_from_men,
                photoVisibility: profile.photo_visibility as PhotoVisibility,
              }}
            />
          </Card>

          <Card
            id="blocked-heading"
            icon={<ShieldBan className="size-5" />}
            title={t("blocked.heading")}
            description={t("blocked.description")}
          >
            <BlockedList people={blocked} />
          </Card>
        </ToastProvider>
      </NextIntlClientProvider>

      <Card
        id="verification-heading"
        icon={<BadgeCheck className="size-5" />}
        title={t("verification.heading")}
        description={t("verification.description")}
      >
        <Link
          href="/verify"
          className="flex min-h-12 items-center gap-3 rounded-input border border-line px-3 py-2 text-body font-medium text-ink outline-offset-2 hover:border-ink"
          data-testid="verify-link"
        >
          <span className="flex-1">{t("verification.open")}</span>
          <Badge tone={verification.state === "approved" ? "accent" : "outline"}>
            {t(`verification.status.${verification.state}`)}
          </Badge>
          <ChevronRight aria-hidden="true" className="size-5 text-muted rtl:rotate-180" />
        </Link>
      </Card>

      <Card
        id="account-heading"
        icon={<LogOut className="size-5 rtl:-scale-x-100" />}
        title={t("account.heading")}
        description={t("account.signOutHint")}
      >
        <SignOutButton label={tAuth("signOut")} className="self-start" />
      </Card>

      <Card
        id="legal-heading"
        icon={<FileText className="size-5" />}
        title={tLegal("heading")}
        description={tLegal("settingsHint", { brand: tBrand("name") })}
      >
        <LegalLinks />
      </Card>

      <Card
        id="data-heading"
        icon={<UserX className="size-5" />}
        title={t("data.heading")}
        description={t("data.description")}
      >
        <div className="flex flex-col gap-2">
          {exportFailed ? (
            <p role="alert" className="text-meta font-medium text-accent-text">
              {t("data.downloadFailed")}
            </p>
          ) : null}
          {/* A plain link: the browser downloads the JSON file (works before hydration). */}
          <a
            href={EXPORT_PATH}
            download
            className={buttonClassName({ variant: "secondary", className: "self-start" })}
            data-testid="download-my-data"
          >
            <Download aria-hidden="true" className="size-4" />
            {t("data.download")}
          </a>
          <p className="text-meta text-muted">{t("data.downloadHint")}</p>
        </div>
        <NextIntlClientProvider messages={pickSafetyMessages(messages, ["data"]) as never}>
          <DeleteAccount />
        </NextIntlClientProvider>
      </Card>
    </div>
  );
}
