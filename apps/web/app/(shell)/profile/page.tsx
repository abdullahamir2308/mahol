import { EmptyState } from "@mahol/ui";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("pages.profile"))("title") };
}

/** PLACEHOLDER (W1.3). W1.6 replaces this file with S9 Profile (self edit + public view). */
export default async function ProfilePage() {
  const t = await getTranslations("pages.profile");
  return (
    <>
      <h1 className="py-2 text-2xl font-bold">{t("title")}</h1>
      <EmptyState title={t("emptyTitle")} description={t("emptyDescription")} />
    </>
  );
}
