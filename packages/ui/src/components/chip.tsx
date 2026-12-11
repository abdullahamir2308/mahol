"use client";

import { Check } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "../lib/cn";
import { Skeleton } from "./skeleton";

export interface ChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  selected?: boolean;
  /** Optional leading icon (hidden while selected, where the check mark takes its place). */
  icon?: ReactNode;
}

/**
 * Toggle chip for interests and filters. Selected = ink fill, cream text AND a check mark,
 * so the state never depends on colour alone. `aria-pressed` exposes it to assistive tech.
 */
export function Chip({ selected = false, icon, className, children, type, ...rest }: ChipProps) {
  return (
    <button
      type={type ?? "button"}
      aria-pressed={selected}
      className={cn(
        "inline-flex min-h-11 max-w-full select-none items-center gap-1.5 rounded-pill border px-4 text-base font-medium transition-colors",
        "disabled:cursor-not-allowed disabled:opacity-50",
        selected
          ? "border-ink bg-ink text-canvas"
          : "border-line bg-surface text-ink hover:bg-sand",
        className,
      )}
      {...rest}
    >
      {selected ? (
        <Check aria-hidden="true" className="size-4 shrink-0" />
      ) : icon ? (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {icon}
        </span>
      ) : null}
      <span className="truncate">{children}</span>
    </button>
  );
}

export interface ChipOption {
  value: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface ChipGroupProps {
  /** Accessible name of the group (e.g. "Interests", "Categories"). */
  label: string;
  options: readonly ChipOption[];
  /** Selected values. Single mode holds zero or one value. */
  value: readonly string[];
  onValueChange: (value: string[]) => void;
  /** "multiple" for interests, "single" for filters. Default "multiple". */
  selectionMode?: "single" | "multiple";
  /** Single mode: tapping the selected chip clears it. Default true (filters). Set false for radio-like choices. */
  allowDeselect?: boolean;
  /** "wrap" for forms (onboarding interests), "scroll" for one-line filter rows. Default "wrap". */
  layout?: "wrap" | "scroll";
  /** Show placeholder chips while options load. */
  loading?: boolean;
  /** Rendered when there are no options. */
  empty?: ReactNode;
  className?: string;
}

export function ChipGroup({
  label,
  options,
  value,
  onValueChange,
  selectionMode = "multiple",
  allowDeselect = true,
  layout = "wrap",
  loading = false,
  empty,
  className,
}: ChipGroupProps) {
  const toggle = (v: string) => {
    const isSelected = value.includes(v);
    if (selectionMode === "single") {
      if (isSelected) onValueChange(allowDeselect ? [] : [v]);
      else onValueChange([v]);
      return;
    }
    onValueChange(isSelected ? value.filter((x) => x !== v) : [...value, v]);
  };

  const layoutClass =
    layout === "scroll"
      ? "flex flex-nowrap gap-2 overflow-x-auto pb-1 [scrollbar-width:none]"
      : "flex flex-wrap gap-2";

  if (loading) {
    return (
      <div role="group" aria-label={label} aria-busy="true" className={cn(layoutClass, className)}>
        {[88, 112, 72, 96, 104].map((w) => (
          <Skeleton key={w} className="h-11 rounded-pill" style={{ inlineSize: w }} />
        ))}
      </div>
    );
  }
  if (options.length === 0 && empty) return <div className={className}>{empty}</div>;

  return (
    <div role="group" aria-label={label} className={cn(layoutClass, className)}>
      {options.map((o) => (
        <Chip
          key={o.value}
          selected={value.includes(o.value)}
          icon={o.icon}
          disabled={o.disabled}
          onClick={() => toggle(o.value)}
          className={layout === "scroll" ? "shrink-0" : undefined}
        >
          {o.label}
        </Chip>
      ))}
    </div>
  );
}
