import { requireOnboardedUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { pickMessages } from "@mahol/i18n";
import { buttonClassName, EmptyState, ToastProvider } from "@mahol/ui";
import { Bell, Settings } from "lucide-react";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import { NotificationList } from "./_components/notification-list";
import { countUnread, loadNotificationsPage } from "./_lib/load";
import { renderNotificationViews } from "./_lib/render";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("notifications"))("title") };
}

/** S11 Notifications: what happened that needs the person, newest first, with a dot on what is unread. */
export default async function NotificationsPage() {
  const { user } = await requireOnboardedUser("/notifications");
  const supabase = await createSupabaseServerClient();
  const [t, messages, page, unread] = await Promise.all([
    getTranslations("notifications"),
    getMessages(),
    loadNotificationsPage(supabase, user.id, null),
    countUnread(supabase, user.id),
  ]);
  const items = await renderNotificationViews(page.rows);

  return (
    <>
      <div className="flex items-center justify-between gap-3 pt-2 pb-2 lg:pt-0">
        <h1 className="text-title">{t("title")}</h1>
        <Link
          href="/settings/notifications"
          aria-label={t("settingsLink")}
          className={buttonClassName({ variant: "ghost", className: "size-11 shrink-0 p-0" })}
        >
          <Settings aria-hidden="true" className="size-6" />
        </Link>
      </div>
      {items.length === 0 ? (
        <div className="rounded-card border border-line bg-surface lg:mx-auto lg:max-w-[35rem]">
          <EmptyState
            className="py-12"
            icon={
              <span className="flex size-16 items-center justify-center rounded-pill bg-sand">
                <Bell aria-hidden="true" className="size-7 text-ink" />
              </span>
            }
            title={t("list.emptyTitle")}
            description={t("list.emptyDescription")}
            action={
              <Link href="/discover" className={buttonClassName({ variant: "secondary" })}>
                {t("list.emptyAction")}
              </Link>
            }
          />
        </div>
      ) : (
        <div className="lg:mx-auto lg:max-w-[40rem]">
          <NextIntlClientProvider messages={pickMessages(messages, ["ui", "notifications"])}>
            <ToastProvider>
              <NotificationList
                initialItems={items}
                initialCursor={page.nextCursor}
                initialUnread={unread}
              />
            </ToastProvider>
          </NextIntlClientProvider>
        </div>
      )}
    </>
  );
}

