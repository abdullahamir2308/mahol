"use client";

import { cn, FieldShell, useFieldIds, type FieldProps } from "@mahol/ui";
import { Check, CircleAlert, Lock } from "lucide-react";
import { useId, type ReactNode, type Ref, type TextareaHTMLAttributes } from "react";

/**
 * Form pieces the design system does not have yet (a multi-line field and radio cards), built from its
 * tokens and its `FieldShell`. They live here until @mahol/ui grows them; the profile form reuses them.
 */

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

/** A labelled group of related controls (chips, cards) with an optional hint and an error. */
export function FieldGroup({
  id,
  legend,
  hint,
  error,
  children,
}: {
  id?: string;
  legend: string;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  const generated = useId();
  const groupId = id ?? `g${generated.replace(/:/g, "")}`;
  return (
    <fieldset
      id={groupId}
      tabIndex={-1}
      aria-describedby={error ? `${groupId}-error` : undefined}
      aria-invalid={error ? true : undefined}
      className="flex flex-col gap-2 outline-none"
    >
      <legend className="mb-1.5 text-base font-medium text-ink">{legend}</legend>
      {hint ? <p className="text-sm text-muted">{hint}</p> : null}
      {children}
      {error ? (
        <p
          id={`${groupId}-error`}
          role="alert"
          className="flex items-start gap-1.5 text-sm font-medium text-accent-text"
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}
    </fieldset>
  );
}

export interface ChoiceOption<V extends string> {
  value: V;
  label: string;
  description?: string;
  icon?: ReactNode;
  /** Why the choice is unavailable. Shown on the card, so a disabled option never looks broken. */
  disabledReason?: string;
  disabled?: boolean;
}

/**
 * Radio cards for choices that need a sentence of explanation (who can join, how people join). Native
 * radio inputs underneath: arrow keys, screen readers and form semantics come for free. The selected card
 * carries a check mark and a heavier border, never colour alone. A locked option shows why.
 */
export function ChoiceCards<V extends string>({
  id,
  name,
  legend,
  hint,
  error,
  value,
  onValueChange,
  options,
}: {
  id?: string;
  name: string;
  legend: string;
  hint?: ReactNode;
  error?: string;
  value: V | null;
  onValueChange: (value: V) => void;
  options: readonly ChoiceOption<V>[];
}) {
  return (
    <FieldGroup id={id} legend={legend} hint={hint} error={error}>
      <div className="flex flex-col gap-3">
        {options.map((option) => {
          const disabled = Boolean(option.disabled);
          return (
            <label
              key={option.value}
              className={cn(
                "relative flex items-start gap-3 rounded-card border p-4",
                "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent",
                disabled
                  ? "cursor-not-allowed border-line bg-canvas text-muted"
                  : "cursor-pointer border-line bg-surface hover:bg-sand has-[:checked]:border-2 has-[:checked]:border-ink has-[:checked]:bg-sand",
              )}
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={value === option.value}
                disabled={disabled}
                onChange={() => onValueChange(option.value)}
                className="peer sr-only"
              />
              <span aria-hidden="true" className="mt-0.5 shrink-0 text-ink">
                {disabled ? <Lock className="size-5 text-muted" /> : option.icon}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={cn("text-base font-bold break-words", !disabled && "text-ink")}>
                  {option.label}
                </span>
                {option.description ? (
                  <span className="text-sm break-words">{option.description}</span>
                ) : null}
                {disabled && option.disabledReason ? (
                  <span className="text-sm font-medium break-words text-ink">
                    {option.disabledReason}
                  </span>
                ) : null}
              </span>
              <Check
                aria-hidden="true"
                className="mt-0.5 size-5 shrink-0 text-ink opacity-0 peer-checked:opacity-100"
              />
            </label>
          );
        })}
      </div>
    </FieldGroup>
  );
}
