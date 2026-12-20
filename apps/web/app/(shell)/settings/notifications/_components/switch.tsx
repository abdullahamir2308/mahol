"use client";

import { cn } from "@mahol/ui";
import { Check } from "lucide-react";

/**
 * An on/off switch (`role="switch"`) with a 44px touch target. State is shown by the thumb's side and
 * a check mark inside it, not by colour alone. The thumb moves with `start`/`end`, so it mirrors in RTL.
 */
export function Switch({
  checked,
  onCheckedChange,
  labelledBy,
  describedBy,
  disabled,
  busy,
  testId,
}: {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  labelledBy: string;
  describedBy?: string;
  disabled?: boolean;
  busy?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-busy={busy || undefined}
      disabled={disabled}
      data-testid={testId}
      onClick={() => onCheckedChange(!checked)}
      className="flex min-h-11 min-w-14 shrink-0 items-center justify-center rounded-pill disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative block h-8 w-14 rounded-pill border transition-colors duration-150",
          checked ? "border-ink bg-ink" : "border-muted bg-surface",
        )}
      >
        <span
          className={cn(
            "absolute top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-pill transition-all duration-150",
            checked ? "end-1 bg-canvas text-ink" : "start-1 bg-muted text-canvas",
          )}
        >
          {checked ? <Check className="size-4" strokeWidth={3} /> : null}
        </span>
      </span>
    </button>
  );
}
