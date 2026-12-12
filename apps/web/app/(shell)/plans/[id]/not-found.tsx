import { buttonClassName, LockedCard } from "@mahol/ui";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

/** Shown for a plan that doesn't exist and for one that isn't the viewer's to manage: the two look the same. */
export default async function ManagePlanNotFound() {
  const t = await getTranslations("plan.unavailable");
  return (
    <LockedCard
      variant="page"
      headingLevel={1}
      title={t("title")}
      description={t("description")}
      action={
        <Link href="/plans" className={buttonClassName()}>
          {(await getTranslations("myPlans"))("title")}
        </Link>
      }
    />
  );
}
