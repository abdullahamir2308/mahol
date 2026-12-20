"use client";

import { BottomNav, type BottomNavItem } from "@mahol/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useUnreadCount } from "./unread-count";

export type ShellNavItem = Omit<BottomNavItem, "active">;

/** True when `pathname` is the item's route or below it (/plans/123 keeps "My plans" active). */
export function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * The only client component in the shell. Labels and icons arrive already translated/rendered from the
 * server layout, so no next-intl code ships to the browser for the shell: it just marks the current route.
 */
export function ShellNav({
  label,
  items,
  className,
  unread = 0,
  unreadLabel,
}: {
  label: string;
  items: readonly ShellNavItem[];
  className?: string;
  /** Unread notifications as the server counted them; the nav keeps it current after navigations. */
  unread?: number;
  /** "{count} unread", already translated, with the placeholder left in. */
  unreadLabel?: string;
}) {
  const pathname = usePathname();
  const unreadCount = useUnreadCount(unread);
  return (
    <BottomNav
      label={label}
      className={className}
      linkAs={Link}
      items={items.map((item) => ({
        ...item,
        active: !item.primary && isActive(pathname, item.href),
        ...(item.key === "notifications" && unreadCount > 0
          ? {
              badgeCount: unreadCount,
              badgeLabel: unreadLabel?.replace("{count}", String(unreadCount)),
            }
          : {}),
      }))}
    />
  );
}
