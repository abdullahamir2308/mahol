"use client";

import { BottomNav, type BottomNavItem } from "@mahol/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";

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
}: {
  label: string;
  items: readonly ShellNavItem[];
  className?: string;
}) {
  const pathname = usePathname();
  return (
    <BottomNav
      label={label}
      className={className}
      linkAs={Link}
      items={items.map((item) => ({
        ...item,
        active: !item.primary && isActive(pathname, item.href),
      }))}
    />
  );
}
