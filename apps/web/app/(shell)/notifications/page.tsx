import { buttonClassName, EmptyState } from "@mahol/ui";
import { Bell } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("pages.notifications"))("title") };
}

/** PLACEHOLDER (W1.3). Notifications (S11) arrive in Phase 2; a designed empty state until then. */
export default async function NotificationsPage() {
  const t = await getTranslations("pages.notifications");
  return (
    <>
      <h1 className="pt-2 pb-4 text-title lg:pt-0">{t("title")}</h1>
      <div className="rounded-card border border-line bg-surface lg:mx-auto lg:max-w-[35rem]">
        <EmptyState
          className="py-12"
          icon={
            <span className="flex size-16 items-center justify-center rounded-pill bg-sand">
              <Bell aria-hidden="true" className="size-7 text-ink" />
            </span>
          }
          title={t("emptyTitle")}
          description={t("emptyDescription")}
          action={
            <Link href="/discover" className={buttonClassName({ variant: "secondary" })}>
              {t("emptyAction")}
            </Link>
          }
        />
      </div>
    </>
  );
}
