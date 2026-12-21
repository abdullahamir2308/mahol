import { TIME_ZONE } from "@mahol/i18n";
import { useFormatter } from "next-intl";
import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { Skeleton } from "./skeleton";

export interface DateTileProps {
  /** UTC instant (ISO string or Date); shown on the Asia/Karachi calendar. */
  date: string | Date;
  /** "sm" overlays card photos, "md" sits in rows, "lg" leads the plan page's date fact. */
  size?: "sm" | "md" | "lg";
  className?: string;
}

/**
 * Month caption over the day number, on a cream surface (Luma's date tile, design.md 2.7.5). Decorative for assistive
 * tech: the full date is always written in text nearby (a `<time>` in the meta line or the fact row).
 */
export function DateTile({ date, size = "md", className }: DateTileProps) {
  const format = useFormatter();
  const value = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(value.getTime())) return null;
  const month = format.dateTime(value, { month: "short", timeZone: TIME_ZONE });
  const day = format.dateTime(value, { day: "numeric", timeZone: TIME_ZONE });
  return (
    <span
      aria-hidden="true"
      data-date-tile=""
      className={cn(
        "inline-flex shrink-0 flex-col items-center justify-center overflow-hidden rounded-input border border-line bg-canvas text-ink num",
        size === "sm" && "min-w-11 px-1.5 py-1",
        size === "md" && "min-w-12 px-2 py-1.5",
        size === "lg" && "size-12",
        className,
      )}
    >
      {/* Urdu month names carry marks above and below the line: they get a normal line box (rtl:leading-snug
          reads 1.7 in Urdu) and the day number, which is only digits, uses the UI font so it fits a tight box. */}
      <span className="text-xs leading-none font-medium tracking-wide text-muted uppercase rtl:leading-snug">
        {month}
      </span>
      <span
        className={cn(
          "leading-none font-bold rtl:font-sans",
          size === "sm" ? "text-lg" : "text-xl",
          size === "lg" && "mt-0.5",
        )}
      >
        {day}
      </span>
    </span>
  );
}

export interface FactRowProps {
  /** A 20px stroke icon, shown in a sand square. Ignored when `leading` is given. */
  icon?: ReactNode;
  /** Replaces the icon square, e.g. a DateTile. */
  leading?: ReactNode;
  /** First line (ink, medium). */
  primary: ReactNode;
  /** Second line (muted). */
  secondary?: ReactNode;
  /** Screen-reader label read before the fact ("Date and time"). */
  label?: string;
  className?: string;
}

/** Icon square + two lines (design.md 2.7.5). Server-safe. Use inside a <ul> as an <li> via `as="li"` wrappers. */
export function FactRow({ icon, leading, primary, secondary, label, className }: FactRowProps) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      {leading ?? (
        <span
          aria-hidden="true"
          className="inline-flex size-12 shrink-0 items-center justify-center rounded-input border border-line bg-canvas text-ink"
        >
          {icon}
        </span>
      )}
      <div className="flex min-w-0 flex-col">
        {label ? <span className="sr-only">{label}: </span> : null}
        <span className="text-body font-medium break-words text-ink">{primary}</span>
        {secondary ? <span className="text-meta break-words text-muted">{secondary}</span> : null}
      </div>
    </div>
  );
}

export interface StatTile {
  key: string;
  label: string;
  value: ReactNode;
  /** Optional 16px icon before the label. */
  icon?: ReactNode;
}

/** 3-up tiles: Spots left · Per person · Level (design.md 2.7.5). A description list, so labels pair with values. */
export function StatTiles({
  items,
  loading = false,
  className,
}: {
  items: readonly StatTile[];
  loading?: boolean;
  className?: string;
}) {
  if (loading) {
    return (
      <div aria-hidden="true" className={cn("grid grid-cols-3 gap-2", className)}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[76px] rounded-tile" />
        ))}
      </div>
    );
  }
  if (items.length === 0) return null;
  return (
    <dl className={cn("grid gap-2", items.length >= 3 ? "grid-cols-3" : "grid-cols-2", className)}>
      {items.map((item) => (
        <div
          key={item.key}
          data-stat={item.key}
          className="flex min-w-0 flex-col-reverse gap-1 rounded-tile border border-line bg-surface p-3"
        >
          <dt className="flex items-center gap-1 text-caption break-words text-muted">
            {item.icon ? (
              <span aria-hidden="true" className="inline-flex shrink-0">
                {item.icon}
              </span>
            ) : null}
            {item.label}
          </dt>
          <dd className="text-card-title [overflow-wrap:anywhere] text-ink num sm:text-heading">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
