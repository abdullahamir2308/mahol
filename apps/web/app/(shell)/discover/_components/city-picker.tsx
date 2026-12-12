"use client";

import { LazySheet } from "@mahol/ui";
import { Check, ChevronDown } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { discoverHref, withFilter, type DiscoverFilters } from "../_lib/filters";
import type { FilterOption } from "./discover-filters";

/**
 * The city in the Discover heading ("Plans in **Lahore** ⌄"): a button that opens a sheet (pop-over
 * on desktop) listing the live cities as links, so each choice is a shareable URL. The button's
 * name is the city itself, so the heading still reads "Plans in Lahore".
 */
export function CityPicker({
  cities,
  current,
  filters,
  title,
  hint,
  children,
}: {
  cities: readonly FilterOption[];
  current: string;
  filters: DiscoverFilters;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* The button's description. Hidden and outside the button, so neither the button's name nor
          the heading picks it up ("Plans in Lahore"); aria-describedby still reads hidden text. */}
      <span id="discover-city-hint" hidden>
        {hint}
      </span>
      <LazySheet
        open={open}
        onOpenChange={setOpen}
        title={title}
        trigger={
          <button
            type="button"
            aria-describedby="discover-city-hint"
            className="press inline-flex items-center gap-1 rounded-tile text-ink underline decoration-accent decoration-2 underline-offset-[0.3em] hover:decoration-ink"
          >
            {children}
            <ChevronDown aria-hidden="true" className="size-6 shrink-0 translate-y-px" />
          </button>
        }
      >
        <ul className="-mx-2 flex flex-col">
          {cities.map((city) => {
            const selected = city.slug === current;
            return (
              <li key={city.slug}>
                <Link
                  href={discoverHref(withFilter(filters, { city: city.slug }))}
                  aria-current={selected ? "true" : undefined}
                  scroll={false}
                  onClick={() => setOpen(false)}
                  className="flex min-h-12 items-center justify-between gap-3 rounded-tile px-2 text-body hover:bg-sand aria-[current=true]:font-semibold"
                >
                  {city.name}
                  {selected ? <Check aria-hidden="true" className="size-5 text-ink" /> : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </LazySheet>
    </>
  );
}
