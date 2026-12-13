"use client";

import { ChevronDown } from "lucide-react";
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
  /** Dial code of the selected country, e.g. "+92" (the default, Pakistan). */
  countryCode?: string;
  /** Longest national number for the selected country (default 10, Pakistan). */
  maxDigits?: number;
  /**
   * Countries to choose from. With two or more, the prefix becomes a country picker (a native
   * select behind the dial code); with one or none it stays a fixed prefix.
   */
  countries?: readonly PhoneInputCountry[];
  /** Called with the `value` of the chosen entry in `countries`. */
  onCountryChange?: (value: string) => void;
  /** `value` of the selected entry in `countries`. */
  country?: string;
  loading?: boolean;
  ref?: Ref<HTMLInputElement>;
}

export interface PhoneInputCountry {
  /** Stable id, e.g. the ISO code "PK". */
  value: string;
  /** Shown in the picker list, e.g. "Pakistan". */
  label: string;
  /** e.g. "+92" */
  dialCode: string;
}

/**
 * Phone field with a "+92" prefix (or a country picker when `countries` has two or more entries).
 *
 * The field itself is always left-to-right, in Urdu too (QA D-11): the prefix sits on the visual left of
 * the digits, so a number always reads "+92 300 1234567". `dir="ltr"` on the field group does that, which
 * makes the logical utilities inside it (`border-e`, `ps-3`, `text-start`) resolve to left and right.
 * The label, hint and error are outside the group and keep following the page direction.
 * Combine with `toE164()` from "@mahol/ui/lib/phone" when submitting.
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
  maxDigits = 10,
  countries,
  onCountryChange,
  country,
  loading = false,
  required,
  ref,
  "aria-describedby": describedByProp,
  ...rest
}: PhoneInputProps) {
  const t = useTranslations("ui.phone");
  const ids = useFieldIds(id);
  const prefixId = `${ids.inputId}-prefix`;
  const picker = countries && countries.length > 1 ? countries : null;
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
        dir="ltr"
        data-invalid={error ? "" : undefined}
        className={cn(
          controlBox,
          "flex items-stretch overflow-hidden focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent",
        )}
      >
        {picker ? (
          <span className="relative flex border-e border-line bg-sand">
            <span
              id={prefixId}
              dir="ltr"
              aria-hidden="true"
              className="flex min-h-11 items-center gap-1 ps-3 pe-2 text-base font-medium text-ink"
            >
              {countryCode}
              <ChevronDown size={16} aria-hidden="true" className="text-muted" />
            </span>
            <select
              aria-label={t("countryCode")}
              value={country}
              onChange={(e) => onCountryChange?.(e.target.value)}
              className="absolute inset-0 cursor-pointer opacity-0"
            >
              {picker.map((c) => (
                <option key={c.value} value={c.value}>
                  {`${c.label} (\u2066${c.dialCode}\u2069)`}
                </option>
              ))}
            </select>
          </span>
        ) : (
          <span
            id={prefixId}
            dir="ltr"
            className="flex min-h-11 items-center border-e border-line bg-sand px-3 text-base font-medium text-ink"
          >
            <span className="sr-only">{t("countryCode")} </span>
            {countryCode}
          </span>
        )}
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
            [picker ? null : prefixId, describedByProp].filter(Boolean).join(" "),
          )}
          onChange={(e) =>
            onValueChange(normalizeNationalNumber(e.target.value, countryCode, maxDigits))
          }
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
