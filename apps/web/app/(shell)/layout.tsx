import { Mark } from "@mahol/ui";
import { Bell, Compass, Plus, Ticket, User } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { LanguageSwitcher } from "./_components/language-switcher";
import { ShellNav, type ShellNavItem } from "./_components/shell-nav";

/**
 * App shell: mobile-first column with a top bar (mark + language), the page, and the bottom nav
 * (Discover, My plans, +, Notifications, Profile). Wave 2 pages go in this route group (app/(shell)/<route>)
 * and replace the placeholder page.tsx files; the shell itself ships almost no client JavaScript.
 */
export default async function ShellLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("shell");
  const brand = (await getTranslations("brand"))("name");

  const items: ShellNavItem[] = [
    {
      key: "discover",
      href: "/discover",
      label: t("nav.discover"),
      icon: <Compass className="size-6" />,
    },
    { key: "plans", href: "/plans", label: t("nav.plans"), icon: <Ticket className="size-6" /> },
    {
      key: "create",
      href: "/create",
      label: t("nav.create"),
      icon: <Plus className="size-6" />,
      primary: true,
    },
    {
      key: "notifications",
      href: "/notifications",
      label: t("nav.notifications"),
      icon: <Bell className="size-6" />,
    },
    {
      key: "profile",
      href: "/profile",
      label: t("nav.profile"),
      icon: <User className="size-6" />,
    },
  ];

  return (
    // 4rem = BOTTOM_NAV_HEIGHT. Toasts sit just above the nav (see --mahol-toast-offset in @mahol/ui).
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col [--mahol-toast-offset:calc(4rem+env(safe-area-inset-bottom)+0.75rem)]">
      <a
        href="#main"
        className="sr-only z-50 rounded-pill bg-ink px-4 py-2 text-canvas focus:not-sr-only focus:absolute focus:start-4 focus:top-2"
      >
        {t("skipToContent")}
      </a>
      <header className="flex items-center justify-between px-4 py-2">
        <Link
          href="/discover"
          aria-label={t("homeLabel", { brand })}
          className="flex size-11 items-center justify-center rounded-pill"
        >
          <Mark size={28} />
        </Link>
        <LanguageSwitcher />
      </header>
      <main
        id="main"
        tabIndex={-1}
        className="flex-1 px-4 pb-[calc(4rem+env(safe-area-inset-bottom)+1rem)] outline-none"
      >
        {children}
      </main>
      <ShellNav label={t("nav.label")} items={items} />
    </div>
  );
}
