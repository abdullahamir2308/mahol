"use client";

import { Button, Input, Select, type SelectOption } from "@mahol/ui";
import { useState } from "react";

export type SearchField =
  | { kind: "text"; name: string; label: string; value: string; hint?: string; maxLength?: number }
  | {
      kind: "select";
      name: string;
      label: string;
      value: string;
      placeholder: string;
      options: readonly SelectOption[];
    };

/**
 * A search form that submits with GET, so the filters live in the URL (shareable, and the back button
 * works). It keeps the typed values in state only to drive the controlled fields.
 */
export function SearchForm({
  action,
  fields,
  submitLabel,
  resetLabel,
}: {
  action: string;
  fields: readonly SearchField[];
  submitLabel: string;
  resetLabel: string;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((field) => [field.name, field.value])),
  );
  return (
    <form
      method="get"
      action={action}
      role="search"
      className="flex flex-col gap-3 lg:flex-row lg:items-end"
    >
      {fields.map((field) =>
        field.kind === "text" ? (
          <Input
            key={field.name}
            name={field.name}
            label={field.label}
            hint={field.hint}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            maxLength={field.maxLength}
            value={values[field.name] ?? ""}
            onChange={(event) => setValues((v) => ({ ...v, [field.name]: event.target.value }))}
            className="lg:flex-1"
          />
        ) : (
          <Select
            key={field.name}
            name={field.name}
            label={field.label}
            placeholder={field.placeholder}
            options={field.options}
            value={values[field.name] ?? ""}
            onValueChange={(value) => setValues((v) => ({ ...v, [field.name]: value }))}
            className="lg:w-56"
          />
        ),
      )}
      <div className="flex gap-2">
        <Button type="submit">{submitLabel}</Button>
        <Button asChild variant="ghost">
          <a href={action}>{resetLabel}</a>
        </Button>
      </div>
    </form>
  );
}
