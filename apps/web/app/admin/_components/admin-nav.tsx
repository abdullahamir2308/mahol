"use client";

import { cn } from "@mahol/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";

export interface AdminNavItem {
  key: string;
  href: string;
  label: string;
  /** A small count shown after the label (for example verifications waiting). */
  count?: number;
}

/** True when `pathname` is the item's page or below it. The overview ("/admin") matches only itself. */
export function isActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * The section links. They look like the design system's tabs (ink, bold and an accent underline for the
 * current one) but they are real links, so every section is a page of its own. Labels arrive translated
 * from the server layout, so this component carries no catalog.
 */
export function AdminNav({ label, items }: { label: string; items: readonly AdminNavItem[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="border-b border-line">
      <ul className="flex gap-1 overflow-x-auto [scrollbar-width:none]">
        {items.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <li key={item.key} className="shrink-0">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative inline-flex min-h-11 items-center gap-1.5 px-4 text-base font-medium text-muted transition-colors hover:text-ink",
                  "after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-pill",
                  active && "font-bold text-ink after:bg-accent",
                )}
              >
                <span>{item.label}</span>
                {item.count ? (
                  <span className="rounded-pill bg-sand px-1.5 text-sm font-medium text-ink">
                    {item.count}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
