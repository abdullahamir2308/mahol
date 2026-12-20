import { buttonClassName, Mark } from "@mahol/ui";
import { Bell, Plus, User } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { LanguageSwitcher } from "./language-switcher";
import { TopBarNav, type TopBarLink } from "./top-bar";

/**
 * Desktop (≥1024px) top bar (design.md 2.7.2): mark + wordmark at the start; Discover, My plans,
 * "Host a plan", Notifications, Profile and the language switch at the end. Signed-out pages (the
 * shareable plan page) get the brand and language only. Hidden below 1024px, where the slim mobile
 * header and the bottom nav take over.
 */
export async function DesktopTopBar({
  signedIn = true,
  unread = 0,
  unreadLabel,
}: {
  signedIn?: boolean;
  /** Unread notifications for the badge on the bell. */
  unread?: number;
  /** "{count} unread" with the placeholder left in. */
  unreadLabel?: string;
}) {
  const [t, brand] = await Promise.all([getTranslations("shell"), getTranslations("brand")]);
  const links: TopBarLink[] = [
    { key: "discover", href: "/discover", label: t("nav.discover") },
    { key: "plans", href: "/plans", label: t("nav.plans") },
  ];
  const icons: TopBarLink[] = [
    {
      key: "notifications",
      href: "/notifications",
      label: t("nav.notifications"),
      icon: <Bell className="size-5" />,
      iconOnly: true,
    },
    {
      key: "profile",
      href: "/profile",
      label: t("nav.profile"),
      icon: <User className="size-5" />,
      iconOnly: true,
    },
  ];
  return (
    <header className="sticky top-0 z-40 hidden border-b border-line bg-canvas/95 backdrop-blur lg:block">
      <div className="mx-auto flex h-16 w-full max-w-[75rem] items-center justify-between gap-6 px-8">
        <Link
          href={signedIn ? "/discover" : "/"}
          aria-label={t("homeLabel", { brand: brand("name") })}
          className="flex min-h-11 items-center gap-2 rounded-pill pe-2"
        >
          <Mark size={30} />
          <span aria-hidden="true" className="text-heading font-bold text-ink">
            {brand("name")}
          </span>
        </Link>
        <div className="flex items-center gap-2">
          {signedIn ? (
            <>
              <TopBarNav label={t("nav.label")} links={links} />
              <Link href="/create" className={buttonClassName({ className: "ms-2" })}>
                <Plus aria-hidden="true" className="size-4" />
                {t("nav.create")}
              </Link>
              <TopBarNav
                label={t("nav.account")}
                links={icons}
                unread={unread}
                unreadLabel={unreadLabel}
              />
            </>
          ) : null}
          <LanguageSwitcher />
        </div>
      </div>
    </header>
  );
}
