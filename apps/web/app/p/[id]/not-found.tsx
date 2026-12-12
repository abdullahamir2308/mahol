import { buttonClassName, LockedCard } from "@mahol/ui";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

/**
 * "This plan isn't available". Shown for a plan that doesn't exist AND for one the viewer may not see
 * (audience rules, drafts): the two are deliberately identical, so the page can't be used to find out
 * whether a women-only or men-only plan exists.
 */
export default async function PlanNotFound() {
  const t = await getTranslations("plan.unavailable");
  return (
    <LockedCard
      variant="page"
      headingLevel={1}
      title={t("title")}
      description={t("description")}
      action={
        <Link href="/discover" className={buttonClassName()}>
          {t("browse")}
        </Link>
      }
    />
  );
}
