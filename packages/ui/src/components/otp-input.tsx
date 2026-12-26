"use client";

import { useTranslations } from "next-intl";
import { useState, type Ref } from "react";
import { cn } from "../lib/cn";
import { toAsciiDigits } from "../lib/phone";
import { controlBox, FieldShell, useFieldIds, type FieldProps } from "./field";
import { LoadingDots } from "./loading-dots";

export interface OtpInputProps extends Omit<FieldProps, "label" | "optional"> {
  /** Visible label. Defaults to the catalog string `ui.otp.label`. */
  label?: string;
  /** Number of digits. Default 6. More than six are shown in two groups (1234 5678). */
  length?: number;
  value: string;
  onValueChange: (value: string) => void;
  /** Fires once when the last digit is entered (or pasted). */
  onComplete?: (value: string) => void;
  disabled?: boolean;
  loading?: boolean;
  autoFocus?: boolean;
  name?: string;
  ref?: Ref<HTMLInputElement>;
}

/**
 * One-time code field. A single transparent <input> sits over the visual digit boxes, so SMS autofill
 * (`autocomplete="one-time-code"`), paste, screen readers and password managers all behave like a
 * normal text field. Digits are always left-to-right, also in RTL.
 */
export function OtpInput({
  label,
  length = 6,
  value,
  onValueChange,
  onComplete,
  disabled,
  loading = false,
  autoFocus,
  name,
  hint,
  error,
  id,
  className,
  ref,
}: OtpInputProps) {
  const t = useTranslations("ui.otp");
  const ids = useFieldIds(id);
  const [focused, setFocused] = useState(false);

  const handleChange = (raw: string) => {
    const next = toAsciiDigits(raw).replace(/\D/g, "").slice(0, length);
    onValueChange(next);
    if (next.length === length && next !== value) onComplete?.(next);
  };

  return (
    <FieldShell
      ids={ids}
      label={label ?? t("label")}
      hint={hint}
      error={error}
      className={className}
    >
      <div dir="ltr" className={cn("relative flex justify-center", length > 6 ? "gap-1" : "gap-2")}>
        {Array.from({ length }, (_, i) => {
          const digit = value[i];
          const active = focused && i === Math.min(value.length, length - 1);
          return (
            <span
              key={i}
              aria-hidden="true"
              data-active={active ? "" : undefined}
              data-invalid={error ? "" : undefined}
              className={cn(
                controlBox,
                "flex h-12 w-12 items-center justify-center text-xl font-medium text-ink data-[active]:border-2 data-[active]:border-accent",
                // Eight boxes share the width of a small phone. The row is always left to right.
                length > 6 && "min-w-0 shrink px-0",
                length > 6 && i === Math.ceil(length / 2) - 1 && "me-3",
                disabled && "opacity-50",
              )}
            >
              {digit ?? ""}
            </span>
          );
        })}
        <input
          ref={ref}
          id={ids.inputId}
          name={name}
          value={value}
          disabled={disabled}
          autoFocus={autoFocus}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={length * 2}
          aria-invalid={error ? true : undefined}
          aria-busy={loading || undefined}
          aria-describedby={ids.describedBy(hint, error)}
          onChange={(e) => handleChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onSelect={(e) => {
            const el = e.currentTarget;
            if (el.selectionStart !== el.value.length)
              el.setSelectionRange(el.value.length, el.value.length);
          }}
          className="absolute inset-0 size-full cursor-text bg-transparent text-transparent caret-transparent opacity-0 outline-none"
        />
      </div>
      {loading ? (
        <div className="flex justify-center text-muted">
          <LoadingDots size={20} />
        </div>
      ) : null}
    </FieldShell>
  );
}
