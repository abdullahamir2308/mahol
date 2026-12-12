import { buttonClassName, LockedCard } from "@mahol/ui";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

/**
 * "This profile isn't available". The same page for a profile that doesn't exist and for one the viewer
 * may not see (hidden from men, banned, deleted), so it cannot be used to find out who is on Mahol.
 * Privacy as a designed state (design.md 2.7.1 #3).
 */
export default async function ProfileNotAvailable() {
  const t = await getTranslations("profile.unavailable");
  return (
    <LockedCard
      variant="page"
      headingLevel={1}
      title={t("title")}
      description={t("description")}
      action={
        <Link href="/discover" className={buttonClassName()}>
          {t("back")}
        </Link>
      }
    />
  );
}
