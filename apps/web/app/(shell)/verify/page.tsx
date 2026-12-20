import { requireOnboardedUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { verificationState } from "@mahol/core";
import { toMaholDbError } from "@mahol/db";
import { pickMessages, TIME_ZONE } from "@mahol/i18n";
import { LockedCard, VerifiedBadge } from "@mahol/ui";
import { BadgeCheck, ChevronLeft, Clock, ShieldAlert } from "lucide-react";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getFormatter, getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import { VerifyForm } from "./_components/verify-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("verify"))("title"), robots: { index: false } };
}

/**
 * S16 Host verification (W2.5): status (none / pending / approved / rejected with the reason) and
 * the upload form when the person may (re)submit. The `verification_decided` notification links
 * here (supabase/functions/notify/templates.ts).
 */
export default async function VerifyPage() {
  const { user, profile } = await requireOnboardedUser("/verify");
  const supabase = await createSupabaseServerClient();
  const [t, format, messages, latestRes] = await Promise.all([
    getTranslations("verify"),
    getFormatter(),
    getMessages(),
    supabase
      .from("host_verifications")
      .select("status, created_at, reviewed_at, reject_reason")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (latestRes.error) throw toMaholDbError(latestRes.error);
  const state = verificationState(Boolean(profile.is_verified_host), latestRes.data ?? null);
  const date = (iso: string) =>
    format.dateTime(new Date(iso), {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: TIME_ZONE,
    });

  const form = (
    <NextIntlClientProvider messages={pickMessages(messages, ["ui", "verify"])}>
      <VerifyForm userId={user.id} />
    </NextIntlClientProvider>
  );

  return (
    <div className="mx-auto flex w-full max-w-[40rem] flex-col gap-6 py-2 lg:py-0">
      <Link
        href="/settings/safety"
        className="inline-flex min-h-11 w-fit items-center gap-1 text-meta font-medium text-muted hover:text-ink"
      >
        <ChevronLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        {t("back")}
      </Link>
      <header className="flex flex-col gap-2">
        <h1 className="text-title">{t("title")}</h1>
        {state.state === "none" || state.state === "rejected" ? (
          <p className="text-body text-muted">{t("intro")}</p>
        ) : null}
      </header>

      <div data-testid={`verify-status-${state.state}`} className="flex flex-col gap-6">
        {state.state === "approved" ? (
          <LockedCard
            icon={<BadgeCheck className="size-6" />}
            title={t("status.approved.title")}
            description={t("status.approved.body")}
            action={<VerifiedBadge />}
          />
        ) : null}

        {state.state === "pending" ? (
          <LockedCard
            icon={<Clock className="size-6" />}
            title={t("status.pending.title")}
            description={t("status.pending.body", { date: date(state.submittedAt) })}
          />
        ) : null}

        {state.state === "rejected" ? (
          <>
            <section
              aria-labelledby="rejected-heading"
              className="flex flex-col gap-2 rounded-card border border-line bg-surface p-4"
            >
              <h2 id="rejected-heading" className="flex items-center gap-2 text-heading">
                <ShieldAlert aria-hidden="true" className="size-5 shrink-0" />
                {t("status.rejected.title")}
              </h2>
              {state.reason ? (
                <p className="text-body break-words text-ink">
                  {t("status.rejected.reason", { reason: state.reason })}
                </p>
              ) : null}
              <p className="text-meta text-muted">{t("status.rejected.body")}</p>
            </section>
            <h2 className="text-heading">{t("status.rejected.retry")}</h2>
            {form}
          </>
        ) : null}

        {state.state === "none" ? form : null}
      </div>
    </div>
  );
}
