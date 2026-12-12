import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { Skeleton } from "./skeleton";

/** Height of the mobile action bar's content row, so pages can pad their bottom (plus the safe area). */
export const ACTION_BAR_HEIGHT = "5.5rem";

export interface StickyActionBarProps {
  /** Start side: price and spots. */
  summary?: ReactNode;
  /** End side: the primary CTA (or the viewer's status). */
  action: ReactNode;
  /** An icon button (share), after the action. */
  extra?: ReactNode;
  /** Region name for assistive tech. */
  label?: string;
  className?: string;
}

const barClasses =
  "fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface shadow-float " +
  "px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]";

/**
 * Mobile action bar (design.md 2.7.5, Airbnb): price + spots on the start side, the primary CTA on the end side, share
 * as an icon button; always in the thumb zone, with safe-area padding. Server-safe; pages pad their bottom by
 * ACTION_BAR_HEIGHT so nothing hides under it.
 */
export function StickyActionBar({
  summary,
  action,
  extra,
  label,
  className,
}: StickyActionBarProps) {
  return (
    <section aria-label={label} className={cn(barClasses, className)}>
      <div className="mx-auto flex w-full max-w-xl items-center gap-3">
        {summary ? <div className="flex min-w-0 flex-1 flex-col">{summary}</div> : null}
        <div className={cn("flex items-center gap-2", !summary && "flex-1")}>
          {action}
          {extra}
        </div>
      </div>
    </section>
  );
}

export interface ActionCardProps {
  /** Big spots meter, price, etc. */
  header?: ReactNode;
  /** The CTA area. */
  children: ReactNode;
  /** Secondary links under the CTA (share). */
  footer?: ReactNode;
  label?: string;
  /**
   * Below 1024px, present the same element as the mobile StickyActionBar (one DOM node, so the CTA and its live state
   * exist once). Use `lg:` classes inside for card-only parts.
   */
  mobileBar?: boolean;
  loading?: boolean;
  className?: string;
}

/**
 * Desktop action card (design.md 2.7.2): sticky in the side column with spots, cost and the CTA, like Airbnb's booking
 * card. With `mobileBar` it collapses into the fixed bottom bar on phones. Server-safe.
 */
export function ActionCard({
  header,
  children,
  footer,
  label,
  mobileBar = false,
  loading = false,
  className,
}: ActionCardProps) {
  if (loading) {
    return (
      <div
        aria-hidden="true"
        className={cn(
          "flex flex-col gap-4 rounded-card border border-line bg-surface p-6",
          className,
        )}
      >
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-14 w-full rounded-pill" />
      </div>
    );
  }
  return (
    <section
      aria-label={label}
      data-action-card=""
      className={cn(
        mobileBar
          ? cn(barClasses, "lg:static lg:z-auto lg:rounded-card lg:border lg:p-6 lg:shadow-none")
          : "rounded-card border border-line bg-surface p-6",
        className,
      )}
    >
      <div
        className={cn(
          "flex w-full flex-col gap-4",
          mobileBar && "mx-auto max-w-xl max-lg:flex-row max-lg:items-center max-lg:gap-3",
        )}
      >
        {header ? (
          <div
            className={cn("flex min-w-0 flex-col gap-2", mobileBar && "max-lg:flex-1 max-lg:gap-0")}
          >
            {header}
          </div>
        ) : null}
        <div className={cn("flex flex-col gap-3", mobileBar && "max-lg:shrink-0")}>{children}</div>
        {footer ? <div className={cn(mobileBar && "max-lg:hidden")}>{footer}</div> : null}
      </div>
    </section>
  );
}
