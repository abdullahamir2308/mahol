import { requireAdminSection } from "@/lib/admin/access";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { PillsNav } from "./_components/pills-nav";

/** Ambassador tools: create a plan for a host, upload many from a CSV, and see what the weekend still needs. */
export default async function AmbassadorLayout({ children }: { children: ReactNode }) {
  await requireAdminSection("ambassador");
  const t = await getTranslations("admin.ambassador");
  return (
    <div className="flex flex-col gap-5">
      <PillsNav
        label={t("tabs.label")}
        items={[
          { key: "create", href: "/admin/ambassador", label: t("tabs.create") },
          { key: "bulk", href: "/admin/ambassador/bulk", label: t("tabs.bulk") },
          { key: "weekend", href: "/admin/ambassador/weekend", label: t("tabs.weekend") },
        ]}
      />
      {children}
    </div>
  );
}
