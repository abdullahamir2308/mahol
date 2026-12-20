import { requireOnboardedUser } from "@/lib/auth";
import { normalizePrefs } from "@mahol/core";
import { pickMessages } from "@mahol/i18n";
import { ToastProvider } from "@mahol/ui";
import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import { NotificationSettings } from "./_components/notification-settings";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("notifications.settings"))("title") };
}

/** S18 Settings → Notifications: push on this device and what to be told about. */
export default async function NotificationSettingsPage() {
  const { profile } = await requireOnboardedUser("/settings/notifications");
  const [t, messages] = await Promise.all([
    getTranslations("notifications.settings"),
    getMessages(),
  ]);

  return (
    <div className="flex flex-col gap-6 py-2 lg:mx-auto lg:max-w-[40rem] lg:py-0">
      <header className="flex flex-col gap-2">
        <Link
          href="/notifications"
          className="inline-flex min-h-11 items-center gap-1 self-start text-meta font-medium text-ink underline"
        >
          <ChevronLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
          {t("back")}
        </Link>
        <h1 className="text-title">{t("title")}</h1>
        <p className="text-body text-muted">{t("intro")}</p>
      </header>
      <NextIntlClientProvider messages={pickMessages(messages, ["ui", "notifications"])}>
        <ToastProvider>
          <NotificationSettings initialPrefs={normalizePrefs(profile.notification_prefs)} />
        </ToastProvider>
      </NextIntlClientProvider>
    </div>
  );
}
