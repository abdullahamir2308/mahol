import type { ElementType, ReactNode } from "react";
import { cn } from "../lib/cn";

export interface BottomNavItem {
  key: string;
  href: string;
  /** Visible label (and accessible name). */
  label: string;
  /** 24px stroke icon. Server-rendered icons can be passed from a Server Component. */
  icon: ReactNode;
  /** Current page. Sets aria-current="page", bold text and the accent indicator. */
  active?: boolean;
  /** The centre "+" action: a filled ink circle; the label becomes visually hidden. */
  primary?: boolean;
  /** Unread count (0 or undefined hides the badge). */
  badgeCount?: number;
  /** Screen-reader text for the badge, e.g. "3 unread". */
  badgeLabel?: string;
}

export interface BottomNavProps {
  /** Accessible name of the navigation landmark. */
  label: string;
  items: readonly BottomNavItem[];
  /** Link component, e.g. next/link. Defaults to <a>. */
  linkAs?: ElementType;
  className?: string;
}

/** Height of the bar without the safe area (use for page bottom padding). */
export const BOTTOM_NAV_HEIGHT = "4rem";

/**
 * Mobile bottom navigation: Discover, My plans, "+", Notifications, Profile. Server-safe: the app
 * decides which item is `active` (e.g. from usePathname in a tiny client wrapper) and passes labels
 * already translated. Order mirrors automatically in RTL because it is a flex row.
 */
export function BottomNav({ label, items, linkAs, className }: BottomNavProps) {
  const LinkTag: ElementType = linkAs ?? "a";
  return (
    <nav
      aria-label={label}
      className={cn(
        "fixed inset-x-0 bottom-0 z-40 border-t border-line bg-canvas pb-[env(safe-area-inset-bottom)]",
        className,
      )}
    >
      <ul className="mx-auto flex max-w-xl items-stretch">
        {items.map((item) => (
          <li key={item.key} className="flex flex-1">
            <LinkTag
              href={item.href}
              aria-current={item.active ? "page" : undefined}
              className={cn(
                "relative flex min-h-16 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[0.8125rem] font-medium text-muted",
                "hover:text-ink aria-[current=page]:font-bold aria-[current=page]:text-ink",
                "before:absolute before:top-0 before:h-0.5 before:w-8 before:rounded-pill aria-[current=page]:before:bg-accent",
                item.primary && "text-ink",
              )}
            >
              {item.primary ? (
                <>
                  <span
                    aria-hidden="true"
                    className="flex size-12 items-center justify-center rounded-pill bg-ink text-canvas shadow-float"
                  >
                    {item.icon}
                  </span>
                  <span className="sr-only">{item.label}</span>
                </>
              ) : (
                <>
                  <span aria-hidden="true" className="relative inline-flex">
                    {item.icon}
                    {item.badgeCount ? (
                      <span
                        aria-hidden="true"
                        className="absolute -top-1 -end-2 flex min-w-4 items-center justify-center rounded-pill bg-accent px-1 text-[0.6875rem] font-bold text-ink"
                      >
                        {item.badgeCount}
                      </span>
                    ) : null}
                  </span>
                  <span className="max-w-full truncate">{item.label}</span>
                  {item.badgeCount && item.badgeLabel ? (
                    <span className="sr-only">{item.badgeLabel}</span>
                  ) : null}
                </>
              )}
            </LinkTag>
          </li>
        ))}
      </ul>
    </nav>
  );
}
