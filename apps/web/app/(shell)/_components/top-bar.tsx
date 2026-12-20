"use client";

import { cn } from "@mahol/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { isActive } from "./shell-nav";
import { useUnreadCount } from "./unread-count";

export interface TopBarLink {
  key: string;
  href: string;
  label: string;
  icon?: ReactNode;
  /** Icon-only on the bar (label becomes the accessible name). */
  iconOnly?: boolean;
}

/**
 * Desktop (≥1024px) top bar links: marks the current route. Everything else in the bar is server
 * rendered by the shell layout; this only needs the pathname.
 */
export function TopBarNav({
  label,
  links,
  unread = 0,
  unreadLabel,
}: {
  label: string;
  links: readonly TopBarLink[];
  /** Unread notifications as the server counted them (shown on the notifications link). */
  unread?: number;
  /** "{count} unread", already translated, with the placeholder left in. */
  unreadLabel?: string;
}) {
  const pathname = usePathname();
  const unreadCount = useUnreadCount(unread);
  return (
    <nav aria-label={label}>
      <ul className="flex items-center gap-1">
        {links.map((link) => {
          const active = isActive(pathname, link.href);
          return (
            <li key={link.key}>
              <Link
                href={link.href}
                aria-current={active ? "page" : undefined}
                aria-label={
                  link.iconOnly
                    ? link.key === "notifications" && unreadCount > 0 && unreadLabel
                      ? `${link.label}, ${unreadLabel.replace("{count}", String(unreadCount))}`
                      : link.label
                    : undefined
                }
                className={cn(
                  "relative flex min-h-11 items-center gap-2 rounded-pill px-3 text-meta text-muted transition-colors duration-150 hover:bg-sand hover:text-ink",
                  "aria-[current=page]:text-ink aria-[current=page]:font-semibold",
                  "after:absolute after:inset-x-3 after:-bottom-[0.6rem] after:h-0.5 after:rounded-pill aria-[current=page]:after:bg-accent",
                  link.iconOnly && "w-11 justify-center px-0 after:inset-x-2",
                )}
              >
                {link.icon ? (
                  <span aria-hidden="true" className="relative inline-flex">
                    {link.icon}
                    {link.key === "notifications" && unreadCount > 0 ? (
                      <span
                        data-testid="unread-badge"
                        className="absolute -top-2 -end-2 flex min-w-4 items-center justify-center rounded-pill bg-accent px-1 text-[0.6875rem] font-bold text-ink"
                      >
                        {unreadCount}
                      </span>
                    ) : null}
                  </span>
                ) : null}
                {link.iconOnly ? null : link.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
