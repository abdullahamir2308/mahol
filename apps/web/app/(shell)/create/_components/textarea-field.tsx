"use client";

import { cn, FieldShell, useFieldIds, type FieldProps } from "@mahol/ui";
import type { Ref, TextareaHTMLAttributes } from "react";

/** In a file of its own: many pages need only this one of the form pieces in `fields.tsx`. */

export interface TextareaFieldProps
  extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "id" | "className">, FieldProps {
  ref?: Ref<HTMLTextAreaElement>;
}

/** Multi-line text field: same label, hint and error behaviour as `Input`. */
export function TextareaField({
  label,
  hint,
  error,
  optional,
  id,
  className,
  rows = 3,
  ref,
  "aria-describedby": describedByProp,
  ...rest
}: TextareaFieldProps) {
  const ids = useFieldIds(id);
  return (
    <FieldShell
      ids={ids}
      label={label}
      hint={hint}
      error={error}
      optional={optional}
      className={className}
    >
      <textarea
        ref={ref}
        id={ids.inputId}
        rows={rows}
        aria-invalid={error ? true : undefined}
        aria-describedby={ids.describedBy(hint, error, describedByProp)}
        className={cn(
          "min-h-11 w-full resize-y rounded-input border border-muted bg-surface px-3 py-2 text-base text-ink",
          "placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-50",
          "aria-invalid:border-2 aria-invalid:border-accent-text",
        )}
        {...rest}
      />
    </FieldShell>
  );
}
