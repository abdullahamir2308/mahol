"use client";

import { ChipGroup, Input, LoadingDots, Select } from "@mahol/ui";
import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { discoverHref, withFilter, type DiscoverFilters } from "../_lib/filters";

export interface FilterOption {
  slug: string;
  name: string;
}

export interface DiscoverFiltersLabels {
  group: string;
  city: string;
  categories: string;
  when: string;
  weekend: string;
  nextWeek: string;
  date: string;
  dateHint: string;
  updating: string;
}

/**
 * City switcher, category chips, "This weekend" / "Next week" and a day picker. Every change is a
 * navigation to a new URL (shareable, back-button safe); the chips update instantly while the server
 * renders the new list. Labels arrive translated from the server page.
 */
export function DiscoverFilters({
  filters,
  citySlug,
  cities,
  categories,
  minDate,
  labels,
}: {
  filters: DiscoverFilters;
  /** The city being shown (the URL's, or the profile default). */
  citySlug: string;
  cities: readonly FilterOption[];
  categories: readonly FilterOption[];
  /** Today in Karachi, "YYYY-MM-DD": the earliest day worth picking. */
  minDate: string;
  labels: DiscoverFiltersLabels;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [shown, setShown] = useOptimistic(filters);

  function go(patch: Partial<DiscoverFilters>) {
    const next = withFilter(shown, patch);
    startTransition(() => {
      setShown(next);
      router.push(discoverHref(next), { scroll: false });
    });
  }

  const activeCity = shown.city ?? citySlug;

  return (
    <section aria-label={labels.group} aria-busy={pending} className="flex flex-col gap-4">
      <Select
        label={labels.city}
        value={activeCity}
        options={cities.map((c) => ({ value: c.slug, label: c.name }))}
        onValueChange={(slug) => slug && go({ city: slug })}
      />
      <ChipGroup
        label={labels.categories}
        layout="scroll"
        selectionMode="single"
        options={categories.map((c) => ({ value: c.slug, label: c.name }))}
        value={shown.category ? [shown.category] : []}
        onValueChange={([slug]) => go({ category: slug ?? null })}
      />
      <ChipGroup
        label={labels.when}
        layout="scroll"
        selectionMode="single"
        options={[
          { value: "weekend", label: labels.weekend },
          { value: "next-week", label: labels.nextWeek },
        ]}
        value={shown.when ? [shown.when] : []}
        onValueChange={([value]) =>
          go({ when: value === "weekend" || value === "next-week" ? value : null })
        }
      />
      <Input
        type="date"
        label={labels.date}
        hint={labels.dateHint}
        min={minDate}
        value={shown.date ?? ""}
        onChange={(e) => go({ date: e.target.value || null })}
      />
      <p role="status" className="flex items-center gap-2 text-sm text-muted empty:hidden">
        {pending ? (
          <>
            <LoadingDots decorative size={18} />
            {labels.updating}
          </>
        ) : null}
      </p>
    </section>
  );
}
