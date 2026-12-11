import { useTranslations } from "next-intl";
import { cn } from "../lib/cn";

/** Plans hold 2-50 people (phase 1 rules). Beyond this many dots the meter scales proportionally. */
export const MAX_DOTS = 12;

/** Dots to draw for `filled` of `total` spots (exported for tests). */
export function meterDots(filled: number, total: number): { filled: number; total: number } {
  const t = Math.max(0, Math.floor(total));
  const f = Math.min(t, Math.max(0, Math.floor(filled)));
  if (t <= MAX_DOTS) return { filled: f, total: t };
  let scaled = Math.round((f / t) * MAX_DOTS);
  // Never show "full" or "empty" unless it is true.
  if (f > 0 && scaled === 0) scaled = 1;
  if (f < t && scaled === MAX_DOTS) scaled = MAX_DOTS - 1;
  return { filled: scaled, total: MAX_DOTS };
}

export interface SpotsMeterProps {
  /** Taken spots (approved members, including the host). */
  filled: number;
  /** Capacity. */
  total: number;
  /** "filled": "7 of 10 filled" (default). "left": "3 spots left" (used on plan cards). */
  labelMode?: "filled" | "left";
  /** Hide the text and expose the count to assistive tech only. Default false. */
  hideLabel?: boolean;
  className?: string;
}

/**
 * Filled dots for taken spots, open orange rings for free spots (design.md 2.2). The text label is the
 * accessible content; the dots are decorative.
 */
export function SpotsMeter({
  filled,
  total,
  labelMode = "filled",
  hideLabel = false,
  className,
}: SpotsMeterProps) {
  const t = useTranslations("ui.spots");
  const dots = meterDots(filled, total);
  const cap = Math.max(0, Math.floor(total));
  const taken = Math.min(cap, Math.max(0, Math.floor(filled)));
  const left = cap - taken;
  const isFull = cap > 0 && left === 0;

  const label =
    labelMode === "left"
      ? isFull
        ? t("full")
        : t("left", { count: left })
      : isFull
        ? t("full")
        : t("filled", { filled: taken, total: cap });

  return (
    <div
      className={cn("inline-flex items-center gap-2", className)}
      role={hideLabel ? "img" : undefined}
      aria-label={hideLabel ? t("dots", { filled: taken, total: cap }) : undefined}
      data-full={isFull || undefined}
    >
      {/* At most MAX_DOTS (12) dots, so they never wrap onto a second line. */}
      <span aria-hidden="true" className="flex shrink-0 items-center gap-1">
        {Array.from({ length: dots.total }, (_, i) =>
          i < dots.filled ? (
            <svg key={i} viewBox="0 0 12 12" className="size-3 text-ink" data-dot="filled">
              <circle cx="6" cy="6" r="5" fill="currentColor" />
            </svg>
          ) : (
            <svg key={i} viewBox="0 0 12 12" className="size-3 text-accent" data-dot="open">
              <circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" strokeWidth="2" />
            </svg>
          ),
        )}
      </span>
      {hideLabel ? null : <span className="text-sm font-medium text-ink">{label}</span>}
    </div>
  );
}
