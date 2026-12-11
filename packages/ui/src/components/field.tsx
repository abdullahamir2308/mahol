import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { cn } from "../lib/cn";

export interface FieldProps {
  /** Visible label. Every input has one (design.md 2.6). */
  label: string;
  /** Helper text under the field. */
  hint?: ReactNode;
  /** Error text. Rendered with an icon and a hidden "Error" prefix so it never relies on colour alone. */
  error?: ReactNode;
  /** Marks the field as optional with the catalog word "optional". */
  optional?: boolean;
  /** Override the generated id (useful for form libraries and tests). */
  id?: string;
  className?: string;
}

export interface FieldIds {
  inputId: string;
  hintId: string;
  errorId: string;
}

/** Stable ids plus the aria attributes an input needs to point at its hint and error. */
export function useFieldIds(id?: string) {
  const generated = useId();
  const inputId = id ?? `f${generated.replace(/:/g, "")}`;
  const ids: FieldIds = { inputId, hintId: `${inputId}-hint`, errorId: `${inputId}-error` };
  const describedBy = (hint: unknown, error: unknown, extra?: string) =>
    [error ? ids.errorId : undefined, hint ? ids.hintId : undefined, extra]
      .filter(Boolean)
      .join(" ") || undefined;
  return { ...ids, describedBy };
}

/** Text metrics of a form control (>= 44px tall, 16px text so iOS does not zoom). */
export const controlText =
  "min-h-11 w-full px-3 text-base text-ink placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-50";

/**
 * Visible boundary of a control. Uses `muted` (not `line`) so the field edge has >= 3:1 contrast on cream
 * (WCAG 1.4.11); invalid state thickens the border and recolours it, and the error text carries an icon.
 */
export const controlBox =
  "rounded-input border border-muted bg-surface aria-invalid:border-2 aria-invalid:border-accent-text " +
  "data-[invalid]:border-2 data-[invalid]:border-accent-text";

export const controlBase = `${controlText} ${controlBox}`;

/** Label + control slot + hint + error. Used by Input, PhoneInput, OtpInput, Select and DateTimePicker. */
export function FieldShell({
  ids,
  label,
  hint,
  error,
  optional,
  className,
  children,
}: FieldProps & { ids: FieldIds; children: ReactNode }) {
  const t = useTranslations("ui");
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={ids.inputId} className="text-base font-medium text-ink">
        {label}
        {optional ? <span className="ms-1.5 font-normal text-muted">({t("optional")})</span> : null}
      </label>
      {children}
      {hint ? (
        <p id={ids.hintId} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={ids.errorId}
          role="alert"
          className="flex items-start gap-1.5 text-sm font-medium text-accent-text"
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            <span className="sr-only">{t("errorPrefix")}: </span>
            {error}
          </span>
        </p>
      ) : null}
    </div>
  );
}
