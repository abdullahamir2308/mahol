"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { Ref } from "react";
import { fromWallTime, isWallDate, toWallTime } from "../lib/datetime";
import { useWhen } from "../lib/use-when";
import { controlBase, FieldShell, useFieldIds, type FieldProps } from "./field";
import { LoadingDots } from "./loading-dots";
import { cn } from "../lib/cn";

export interface DateTimePickerProps extends FieldProps {
  /**
   * "datetime" (default): value is a UTC ISO instant, e.g. "2026-12-20T13:00:00.000Z".
   * "date": value is a calendar date "YYYY-MM-DD" (for multi-day end dates).
   */
  mode?: "datetime" | "date";
  value: string | null;
  onValueChange: (value: string | null) => void;
  /** Same format as `value`. */
  min?: string;
  max?: string;
  disabled?: boolean;
  required?: boolean;
  loading?: boolean;
  name?: string;
  ref?: Ref<HTMLInputElement>;
}

/**
 * Date and time field. It wraps the platform picker (`datetime-local` / `date`): the best phone UX, no
 * JavaScript calendar, accessible by default. The host types Pakistan time (Asia/Karachi); the value
 * is a UTC instant. A text summary under the field repeats the choice in the app language, because
 * native pickers follow the device locale, not the page language.
 */
export function DateTimePicker({
  mode = "datetime",
  label,
  hint,
  error,
  optional,
  id,
  className,
  value,
  onValueChange,
  min,
  max,
  disabled,
  required,
  loading = false,
  name,
  ref,
}: DateTimePickerProps) {
  const t = useTranslations("ui.dateTimePicker");
  const format = useFormatter();
  const formatWhen = useWhen();
  const ids = useFieldIds(id);
  const summaryId = `${ids.inputId}-summary`;
  const isDate = mode === "date";

  const inputValue = value ? (isDate ? (isWallDate(value) ? value : "") : toWallTime(value)) : "";
  const toInput = (v: string | undefined) => (v ? (isDate ? v : toWallTime(v)) : undefined);

  let summary: string | null = null;
  if (value && inputValue) {
    if (isDate) {
      const [y, m, d] = value.split("-").map(Number) as [number, number, number];
      summary = format.dateTime(new Date(Date.UTC(y, m - 1, d)), {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      });
    } else {
      summary = t("summary", { when: formatWhen(new Date(value), "long") });
    }
  }

  return (
    <FieldShell
      ids={ids}
      label={label}
      hint={hint}
      error={error}
      optional={optional}
      className={className}
    >
      <div className="relative">
        <input
          ref={ref}
          id={ids.inputId}
          name={name}
          type={isDate ? "date" : "datetime-local"}
          value={inputValue}
          min={toInput(min)}
          max={toInput(max)}
          step={isDate ? undefined : 300}
          disabled={disabled || loading}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-busy={loading || undefined}
          aria-describedby={ids.describedBy(hint, error, summaryId)}
          onChange={(e) => {
            const raw = e.target.value;
            onValueChange(
              raw ? (isDate ? (isWallDate(raw) ? raw : null) : fromWallTime(raw)) : null,
            );
          }}
          className={cn(controlBase, "text-start", loading && "pe-10")}
        />
        {loading ? (
          <span className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-muted">
            <LoadingDots decorative size={18} />
          </span>
        ) : null}
      </div>
      <p
        id={summaryId}
        aria-live="polite"
        className={cn("text-sm", summary ? "font-medium text-ink" : "text-muted")}
      >
        {summary ?? t("empty")}
      </p>
    </FieldShell>
  );
}
