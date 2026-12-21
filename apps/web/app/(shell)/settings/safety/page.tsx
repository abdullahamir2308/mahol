import { SignOutButton } from "@/app/(auth)/_components/sign-out-button";
import { pickSafetyMessages } from "@/components/safety/safety-intl";
import { requireOnboardedUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { canHideFromMen, verificationState, type PhotoVisibility } from "@mahol/core";
import { toMaholDbError } from "@mahol/db";
import { TIME_ZONE } from "@mahol/i18n";
import { Badge, ToastProvider } from "@mahol/ui";
import { BadgeCheck, ChevronRight, EyeOff, LogOut, ShieldBan } from "lucide-react";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getFormatter, getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { BlockedList } from "./_components/blocked-list";
import { PrivacyForm } from "./_components/privacy-form";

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
 * blocked people with unblock, the host verification status (S16), and sign-out for this device
 * (which also turns push off). Every rule here is enforced by the database, not by this page.
 */
export default async function SafetySettingsPage() {
  const { user, profile } = await requireOnboardedUser("/settings/safety");
  const supabase = await createSupabaseServerClient();
  const [t, tAuth, messages, format, blocksRes, verificationRes] = await Promise.all([
    getTranslations("safety"),
    getTranslations("auth"),
    getMessages(),
    getFormatter(),
    // RLS: only rows where you are the blocker (the blocked person is never told).
    supabase
      .from("blocks")
      .select("blocked_id, created_at")
      .eq("blocker_id", user.id)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("host_verifications")
      .select("status, created_at, reviewed_at, reject_reason")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (blocksRes.error) throw toMaholDbError(blocksRes.error);
  if (verificationRes.error) throw toMaholDbError(verificationRes.error);

  const verification = verificationState(
    Boolean(profile.is_verified_host),
    verificationRes.data ?? null,
  );
  const blocked = (blocksRes.data ?? []).map((row) => ({
    userId: row.blocked_id,
    since: t("blocked.since", {
      date: format.dateTime(new Date(row.created_at), {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: TIME_ZONE,
      }),
    }),
  }));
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
    </div>
  );
}
