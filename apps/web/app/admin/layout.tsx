import { LanguageSwitcher } from "@/app/(shell)/_components/language-switcher";
import { requireStaff } from "@/lib/admin/access";
import { enforceAccountGate } from "@/lib/auth-profile-enforce";
import { countPendingVerifications } from "@/lib/admin/queries";
import { canAccessSection, sectionsFor, type AdminSection } from "@mahol/core";
import { pickMessages } from "@mahol/i18n";
import { buttonClassName, Mark, ToastProvider } from "@mahol/ui";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { AdminNav, type AdminNavItem } from "./_components/admin-nav";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: (await getTranslations("admin"))("title"),
    // Staff only: never indexed, never followed.
    robots: { index: false, follow: false },
  };
}

const HREF: Record<AdminSection, string> = {
  overview: "/admin",
  reports: "/admin/reports",
  audit: "/admin/audit",
  verifications: "/admin/verifications",
  users: "/admin/users",
  invites: "/admin/invites",
  plans: "/admin/plans",
  words: "/admin/words",
  settings: "/admin/settings",
  ambassador: "/admin/ambassador",
};

/**
 * Shell of the admin console (W2.6). The role check here keeps people who are not staff out of every
 * admin page with a 404; someone who is not signed in is sent to sign in and back. It is not the only check: layouts do not run again on client navigations, so each
 * page asks for its own section, each server action checks the role, and the database refuses the calls
 * and rows a role may not have (RLS and the role checks inside the functions).
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  // The account gate first (paused or not accepted terms), so a suspended staff member sees why.
  await enforceAccountGate();
  const ctx = await requireStaff();

  const [t, tBrand, messages] = await Promise.all([
    getTranslations("admin"),
    getTranslations("brand"),
    getMessages(),
  ]);

  let pending: number | undefined;
  if (canAccessSection(ctx.role, "verifications")) {
    try {
      pending = await countPendingVerifications(ctx.client);
    } catch {
      pending = undefined; // a failed count must not take the whole console down
    }
  }

  // An ambassador's home is the ambassador tools: the moderation overview is not theirs.
  const sections = sectionsFor(ctx.role).filter(
    (section) => !(section === "overview" && ctx.role === "ambassador"),
  );
  const items: AdminNavItem[] = sections.map((section) => ({
    key: section,
    href: HREF[section],
    label: t(`nav.${section}`),
    ...(section === "verifications" && pending ? { count: pending } : {}),
  }));

  return (
    <div className="flex min-h-dvh w-full flex-col [--mahol-toast-offset:1rem]">
      <a
        href="#main"
        className="sr-only z-50 rounded-pill bg-ink px-4 py-2 text-canvas focus:not-sr-only focus:absolute focus:start-4 focus:top-2"
      >
        {t("skipToContent")}
      </a>
      <header className="mx-auto flex w-full max-w-[75rem] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2 lg:px-8">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href="/discover"
            aria-label={t("backToApp", { brand: tBrand("name") })}
            className="flex size-11 shrink-0 items-center justify-center rounded-pill"
          >
            <Mark size={28} />
          </Link>
          <div className="flex min-w-0 flex-col">
            <span className="text-card-title">{t("title")}</span>
            <span className="text-caption text-muted" data-testid="admin-role">
              {t("signedInAs", { role: t(`roles.${ctx.role}`) })}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <Link href="/discover" className={buttonClassName({ variant: "ghost" })}>
            {t("backToApp", { brand: tBrand("name") })}
          </Link>
          <LanguageSwitcher />
        </div>
      </header>
      <div className="mx-auto w-full max-w-[75rem] px-4 lg:px-8">
        <AdminNav label={t("nav.label")} items={items} />
      </div>
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-[75rem] flex-1 px-4 py-6 pb-16 outline-none lg:px-8"
      >
        <NextIntlClientProvider
          messages={pickMessages(messages, [
            "ui",
            "admin",
            "brand",
            "notify",
            "accountStatus",
            "cities",
          ])}
        >
          <ToastProvider>{children}</ToastProvider>
        </NextIntlClientProvider>
      </main>
    </div>
  );
}
