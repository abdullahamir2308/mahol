"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ChangeEvent, Ref, SelectHTMLAttributes } from "react";
import { cn } from "../lib/cn";
import { controlBase, FieldShell, useFieldIds, type FieldProps } from "./field";
import { LoadingDots } from "./loading-dots";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps
  extends
    Omit<
      SelectHTMLAttributes<HTMLSelectElement>,
      "id" | "value" | "onChange" | "className" | "size"
    >,
    FieldProps {
  options: readonly SelectOption[];
  value: string;
  onValueChange: (value: string) => void;
  /** Shown as the first, empty choice. Defaults to the catalog string `ui.select.placeholder`. */
  placeholder?: string;
  /** Disables the control and shows the loader while options are fetched. */
  loading?: boolean;
  ref?: Ref<HTMLSelectElement>;
}

/**
 * Styled native <select>. We deliberately use the platform control: it opens the OS picker on phones
 * (best thumb UX on cheap Android), is fully accessible, follows `dir`, and costs no JavaScript.
 */
export function Select({
  label,
  hint,
  error,
  optional,
  id,
  className,
  options,
  value,
  onValueChange,
  placeholder,
  loading = false,
  disabled,
  required,
  ref,
  "aria-describedby": describedByProp,
  ...rest
}: SelectProps) {
  const t = useTranslations("ui.select");
  const ids = useFieldIds(id);
  const empty = options.length === 0;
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
        <select
          ref={ref}
          id={ids.inputId}
          value={value}
          required={required}
          disabled={disabled || loading || empty}
          aria-invalid={error ? true : undefined}
          aria-busy={loading || undefined}
          aria-describedby={ids.describedBy(hint, error, describedByProp)}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => onValueChange(e.target.value)}
          className={cn(controlBase, "appearance-none truncate ps-3 pe-10", !value && "text-muted")}
          {...rest}
        >
          <option value="">{empty ? t("noOptions") : (placeholder ?? t("placeholder"))}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled} className="text-ink">
              {o.label}
            </option>
          ))}
        </select>
        <span className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-ink">
          {loading ? (
            <LoadingDots decorative size={18} />
          ) : (
            <ChevronDown aria-hidden="true" className="size-5" />
          )}
        </span>
      </div>
    </FieldShell>
  );
}
