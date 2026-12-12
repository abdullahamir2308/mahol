"use client";

import type { InputHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "../lib/cn";
import { controlBase, FieldShell, useFieldIds, type FieldProps } from "./field";
import { LoadingDots } from "./loading-dots";

export interface InputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "size" | "className">, FieldProps {
  /** Content inside the field at the start edge (icon or short text). Mirrors in RTL. */
  startAdornment?: ReactNode;
  /** Content inside the field at the end edge. Replaced by the loader while `loading`. */
  endAdornment?: ReactNode;
  /** Shows the six-dot loader at the end edge and sets aria-busy (e.g. while validating). */
  loading?: boolean;
  /** Class for the outer wrapper. */
  className?: string;
  ref?: Ref<HTMLInputElement>;
}

export function Input({
  label,
  hint,
  error,
  optional,
  id,
  className,
  startAdornment,
  endAdornment,
  loading = false,
  required,
  ref,
  "aria-describedby": describedByProp,
  ...rest
}: InputProps) {
  const ids = useFieldIds(id);
  const hasStart = Boolean(startAdornment);
  const hasEnd = Boolean(endAdornment) || loading;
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
        {hasStart ? (
          <span className="pointer-events-none absolute inset-y-0 start-3 flex items-center text-muted">
            {startAdornment}
          </span>
        ) : null}
        <input
          ref={ref}
          id={ids.inputId}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-busy={loading || undefined}
          aria-describedby={ids.describedBy(hint, error, describedByProp)}
          className={cn(controlBase, hasStart && "ps-10", hasEnd && "pe-10")}
          {...rest}
        />
        {hasEnd ? (
          <span className="absolute inset-y-0 end-3 flex items-center text-muted">
            {loading ? <LoadingDots decorative size={18} /> : endAdornment}
          </span>
        ) : null}
      </div>
    </FieldShell>
  );
}
