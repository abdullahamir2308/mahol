import { EmptyState } from "@mahol/ui";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("pages.create"))("title") };
}

/** PLACEHOLDER (W1.3). W1.6 replaces this file with S6 Create/Edit plan. */
export default async function CreatePage() {
  const t = await getTranslations("pages.create");
  return (
    <>
      <h1 className="py-2 text-2xl font-bold">{t("title")}</h1>
      <EmptyState title={t("emptyTitle")} description={t("emptyDescription")} />
    </>
  );
}
