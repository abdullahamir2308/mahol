"use client";

import { LayoutGrid } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { CategoryIconCircle } from "./category";
import { Skeleton } from "./skeleton";

export interface CategoryRailOption {
  /** What `onValueChange` receives (usually the category slug). */
  value: string;
  label: string;
  /** Category slug for the tint and icon (defaults to `value`). */
  slug?: string;
}

export interface CategoryRailProps {
  /** Accessible name of the group ("Categories"). */
  label: string;
  options: readonly CategoryRailOption[];
  /** The selected value, or null for "All". */
  value: string | null;
  onValueChange: (value: string | null) => void;
  /** Adds an "All" chip first (selected when `value` is null). Default true. */
  showAll?: boolean;
  loading?: boolean;
  /** Rendered instead of the rail when there are no options. */
  empty?: ReactNode;
  className?: string;
}

/**
 * Horizontally scrolling category chips with tinted icon circles and scroll-snap (design.md 2.7.5). Selected = ink fill
 * + cream text, exposed with `aria-pressed`. Tapping the selected chip clears it (back to "All"). The rail bleeds into
 * the page gutter so chips scroll edge to edge on phones.
 */
export function CategoryRail({
  label,
  options,
  value,
  onValueChange,
  showAll = true,
  loading = false,
  empty,
  className,
}: CategoryRailProps) {
  const t = useTranslations("ui.categoryRail");
  if (loading) {
    return (
      <div aria-hidden="true" className={cn("flex gap-2 overflow-hidden", className)}>
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-11 w-32 shrink-0 rounded-pill" />
        ))}
      </div>
    );
  }
  if (options.length === 0) return empty ? <>{empty}</> : null;

  const chip = (
    key: string,
    selected: boolean,
    onClick: () => void,
    icon: ReactNode,
    text: string,
  ) => (
    <button
      key={key}
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "press inline-flex min-h-11 shrink-0 items-center gap-2 rounded-pill border py-1.5 ps-1.5 pe-4 text-meta transition-colors",
        selected
          ? "border-ink bg-ink text-canvas"
          : "border-line bg-surface text-ink hover:bg-sand",
      )}
    >
      {icon}
      <span className="whitespace-nowrap">{text}</span>
    </button>
  );

  return (
    <div
      role="group"
      aria-label={label}
      className={cn("rail -mx-4 gap-2 px-4 py-0.5 lg:mx-0 lg:flex-wrap lg:px-0", className)}
    >
      {showAll
        ? chip(
            "__all",
            value === null,
            () => onValueChange(null),
            <span
              aria-hidden="true"
              className={cn(
                "inline-flex size-8 shrink-0 items-center justify-center rounded-pill",
                value === null ? "bg-canvas text-ink" : "bg-sand text-ink",
              )}
            >
              <LayoutGrid className="size-[18px]" />
            </span>,
            t("all"),
          )
        : null}
      {options.map((option) => {
        const selected = option.value === value;
        return chip(
          option.value,
          selected,
          () => onValueChange(selected ? null : option.value),
          <CategoryIconCircle slug={option.slug ?? option.value} />,
          option.label,
        );
      })}
    </div>
  );
}
