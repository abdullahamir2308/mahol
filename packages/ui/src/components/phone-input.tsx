"use client";

import { useTranslations } from "next-intl";
import type { InputHTMLAttributes, Ref } from "react";
import { cn } from "../lib/cn";
import { normalizeNationalNumber, PK_COUNTRY_CODE } from "../lib/phone";
import { controlBox, controlText, FieldShell, useFieldIds, type FieldProps } from "./field";
import { LoadingDots } from "./loading-dots";

export interface PhoneInputProps
  extends
    Omit<
      InputHTMLAttributes<HTMLInputElement>,
      "id" | "value" | "onChange" | "type" | "size" | "className"
    >,
    FieldProps {
  /** National number as digits only, without country code or leading 0 (e.g. "3001234567"). */
  value: string;
  /** Called with the normalised national number. Pasting "+92 300 1234567" or "0300-1234567" works. */
  onValueChange: (national: string) => void;
  /** Default "+92" (Pakistan). */
  countryCode?: string;
  loading?: boolean;
  ref?: Ref<HTMLInputElement>;
}

/**
 * Phone field with a fixed "+92" prefix. Numbers are always left-to-right (even in Urdu), and the
 * prefix sits at the start edge. Combine with `toE164()` from "@mahol/ui/lib/phone" when submitting.
 */
export function PhoneInput({
  label,
  hint,
  error,
  optional,
  id,
  className,
  value,
  onValueChange,
  countryCode = PK_COUNTRY_CODE,
  loading = false,
  required,
  ref,
  "aria-describedby": describedByProp,
  ...rest
}: PhoneInputProps) {
  const t = useTranslations("ui.phone");
  const ids = useFieldIds(id);
  const prefixId = `${ids.inputId}-prefix`;
  return (
    <FieldShell
      ids={ids}
      label={label}
      hint={hint}
      error={error}
      optional={optional}
      className={className}
    >
      <div
        data-invalid={error ? "" : undefined}
        className={cn(
          controlBox,
          "flex items-stretch overflow-hidden focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent",
        )}
      >
        <span
          id={prefixId}
          dir="ltr"
          className="flex min-h-11 items-center border-e border-line bg-sand px-3 text-base font-medium text-ink"
        >
          <span className="sr-only">{t("countryCode")} </span>
          {countryCode}
        </span>
        <input
          ref={ref}
          id={ids.inputId}
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          dir="ltr"
          value={value}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-busy={loading || undefined}
          aria-describedby={ids.describedBy(
            hint,
            error,
            [prefixId, describedByProp].filter(Boolean).join(" "),
          )}
          onChange={(e) => onValueChange(normalizeNationalNumber(e.target.value, countryCode))}
          className={cn(
            controlText,
            "min-w-0 flex-1 bg-transparent text-start focus-visible:outline-none",
          )}
          {...rest}
        />
        {loading ? (
          <span className="flex items-center pe-3 text-muted">
            <LoadingDots decorative size={18} />
          </span>
        ) : null}
      </div>
    </FieldShell>
  );
}
