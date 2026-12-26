"use client";

import { CitySheet } from "@/components/cities/city-sheet";
import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { discoverHref, withFilter, type DiscoverFilters } from "../_lib/filters";

/**
 * The city in the Discover heading ("Plans in **Lahore** ⌄"): a button that opens the city picker. A choice is
 * a normal navigation, so every city view has a URL to share. The button's name is the city itself, so the
 * heading still reads "Plans in Lahore".
 */
export function CityPicker({
  cityId,
  filters,
  hint,
  children,
}: {
  cityId: string;
  filters: DiscoverFilters;
  hint: string;
  children: ReactNode;
}) {
  const router = useRouter();
  return (
    <>
      {/* The button's description. Hidden and outside the button, so neither the button's name nor
          the heading picks it up ("Plans in Lahore"); aria-describedby still reads hidden text. */}
      <span id="discover-city-hint" hidden>
        {hint}
      </span>
      <CitySheet
        value={cityId}
        onSelect={(city) =>
          router.push(discoverHref(withFilter(filters, { city: city.slug })), { scroll: false })
        }
        trigger={
          <button
            type="button"
            aria-describedby="discover-city-hint"
            className="press inline-flex items-center gap-1 rounded-tile text-start text-ink underline decoration-accent decoration-2 underline-offset-[0.3em] hover:decoration-ink"
          >
            {children}
            <ChevronDown aria-hidden="true" className="size-6 shrink-0 translate-y-px" />
          </button>
        }
      />
    </>
  );
}
