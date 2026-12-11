import { EmptyState } from "@mahol/ui";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("pages.notifications"))("title") };
}

/** PLACEHOLDER (W1.3). Notifications (S11) arrive in Phase 2. */
export default async function NotificationsPage() {
  const t = await getTranslations("pages.notifications");
  return (
    <>
      <h1 className="py-2 text-2xl font-bold">{t("title")}</h1>
      <EmptyState title={t("emptyTitle")} description={t("emptyDescription")} />
    </>
  );
}
