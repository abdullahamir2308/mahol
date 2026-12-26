"use client";

import type { CityEntry } from "@mahol/core";
import { cn } from "@mahol/ui";
import { ChevronDown } from "lucide-react";
import { FieldShell, useFieldIds } from "@mahol/ui";
import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { CitySheet, type CityRequestNote } from "./city-sheet";

/** A form field for a city: looks like a select, opens the searchable picker. */
export function CityField({
  id,
  label,
  placeholder,
  value,
  valueName,
  onChange,
  error,
  allowRequest = false,
}: {
  id: string;
  label: string;
  placeholder: string;
  /** Id of the chosen city, or "". */
  value: string;
  /** Its name in the viewer's language (the page knows it; the list isn't loaded yet). */
  valueName: string;
  onChange: (id: string, name: string) => void;
  error?: ReactNode;
  allowRequest?: boolean;
}) {
  const t = useTranslations("cities");
  const locale = useLocale() === "ur" ? "ur" : "en";
  const ids = useFieldIds(id);
  const [note, setNote] = useState<CityRequestNote | null>(null);
  const hint =
    note && valueName ? (
      <span role="status">
        {t(note.sent ? "request.sent" : "request.failed", { name: note.name, city: valueName })}
      </span>
    ) : undefined;

  return (
    <FieldShell ids={ids} label={label} hint={hint} error={error}>
      <CitySheet
        value={value}
        onSelect={(city: CityEntry) => {
          setNote(null);
          onChange(city.id, city[locale]);
        }}
        onRequest={allowRequest ? setNote : undefined}
        trigger={
          <button
            type="button"
            id={ids.inputId}
            // The field's label and the chosen city: a label alone would hide the value from screen readers.
            aria-label={valueName ? `${label}: ${valueName}` : `${label}: ${placeholder}`}
            aria-describedby={ids.describedBy(hint, error)}
            data-invalid={error ? "" : undefined}
            data-value={value}
            className={cn(
              "flex min-h-11 w-full items-center justify-between gap-2 rounded-input border border-muted bg-surface ps-3 pe-3 text-start text-base",
              "data-[invalid]:border-2 data-[invalid]:border-accent-text",
              valueName ? "text-ink" : "text-muted",
            )}
          >
            <span className="min-w-0 truncate">{valueName || placeholder}</span>
            <ChevronDown aria-hidden="true" className="size-5 shrink-0 text-ink" />
          </button>
        }
      />
    </FieldShell>
  );
}
