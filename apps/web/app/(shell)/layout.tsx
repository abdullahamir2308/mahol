import { getSessionUser } from "@/lib/auth";
import { enforceAccountGate } from "@/lib/auth-profile-enforce";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { unreadBadgeCount } from "@mahol/core";
import { Mark } from "@mahol/ui";
import { Bell, Compass, Plus, Ticket, User } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { LanguageSwitcher } from "./_components/language-switcher";
import { ShellNav, type ShellNavItem } from "./_components/shell-nav";
import { DesktopTopBar } from "./_components/desktop-top-bar";
import { PushSync } from "./_components/push-sync";
import { countUnread } from "./notifications/_lib/load";

/**
 * App shell (docs/design.md §2.7.2). Mobile: a 560px column with a slim header (mark + language),
 * the page, and the bottom nav (Discover, My plans, +, Notifications, Profile). Desktop (≥1024px):
 * a top bar (mark + wordmark at the start; Discover, My plans, "Host a plan", Notifications,
 * Profile and language at the end), no bottom nav, and content up to 1200px with 32px gutters.
 * The shell ships almost no client JavaScript: only the two route-aware nav lists.
 *
 * Every signed-in page is under here, so this is also the second line of the account gate (the proxy
 * is the first): nobody gets a page without an active account and the current terms accepted. Free
 * while the proxy's hint is fresh; fails closed otherwise (lib/auth-profile-enforce.ts).
 */
export default async function ShellLayout({ children }: { children: ReactNode }) {
  await enforceAccountGate();
  const t = await getTranslations("shell");
  const brand = (await getTranslations("brand"))("name");
  // The badge on the Notifications item. A failed count never breaks a page (it reads as 0).
  const user = await getSessionUser();
  const unread = user
    ? unreadBadgeCount(await countUnread(await createSupabaseServerClient(), user.id))
    : 0;
  const unreadLabel = (await getTranslations("notifications.list"))("navBadge", {
    count: "{count}",
  });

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
    <div className="flex min-h-dvh w-full flex-col [--mahol-toast-offset:calc(4rem+env(safe-area-inset-bottom)+0.75rem)] lg:[--mahol-toast-offset:1.5rem]">
      <a
        href="#main"
        className="sr-only z-50 rounded-pill bg-ink px-4 py-2 text-canvas focus:not-sr-only focus:absolute focus:start-4 focus:top-2"
      >
        {t("skipToContent")}
      </a>
      <header className="mx-auto flex w-full max-w-[35rem] items-center justify-between px-4 py-2 lg:hidden">
        <Link
          href="/discover"
          aria-label={t("homeLabel", { brand })}
          className="flex size-11 items-center justify-center rounded-pill"
        >
          <Mark size={28} />
        </Link>
        <LanguageSwitcher />
      </header>
      <DesktopTopBar unread={unread} unreadLabel={unreadLabel} />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-[35rem] flex-1 px-4 pb-[calc(4rem+env(safe-area-inset-bottom)+1rem)] outline-none lg:max-w-[75rem] lg:px-8 lg:pt-8 lg:pb-16"
      >
        {children}
      </main>
      <ShellNav
        label={t("nav.label")}
        items={items}
        className="lg:hidden"
        unread={unread}
        unreadLabel={unreadLabel}
      />
      <PushSync />
    </div>
  );
}
