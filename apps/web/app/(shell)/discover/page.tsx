import { buttonClassName, EmptyState } from "@mahol/ui";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("pages.discover"))("title") };
}

/** PLACEHOLDER (W1.3). W1.5 replaces this file with S4 Discover; keep it inside the (shell) route group. */
export default async function DiscoverPage() {
  const t = await getTranslations("pages.discover");
  return (
    <>
      <h1 className="py-2 text-2xl font-bold">{t("title")}</h1>
      <EmptyState
        title={t("emptyTitle")}
        description={t("emptyDescription")}
        action={
          <Link href="/create" className={buttonClassName()}>
            {t("cta")}
          </Link>
        }
      />
    </>
  );
}
