"use client";

import { Button, CategoryRail, cn, Input, LazySheet, LoadingDots } from "@mahol/ui";
import { CalendarDays } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useOptimistic,
  useState,
  useTransition,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { discoverHref, withFilter, type DiscoverFilters } from "../_lib/filters";

export interface FilterOption {
  slug: string;
  name: string;
}

export interface DiscoverFiltersLabels {
  group: string;
  categories: string;
  when: string;
  anyTime: string;
  weekend: string;
  nextWeek: string;
  pickDay: string;
  daySheet: string;
  date: string;
  dateHint: string;
  anyDay: string;
  showDay: string;
  updating: string;
}

function Segment({
  selected,
  children,
  icon,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { selected: boolean; icon?: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        "press inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-pill px-4 text-meta whitespace-nowrap transition-colors duration-150",
        selected ? "bg-ink text-canvas" : "text-ink hover:bg-sand",
        className,
      )}
      {...rest}
    >
      {icon ? (
        <span aria-hidden="true" className="inline-flex">
          {icon}
        </span>
      ) : null}
      {children}
    </button>
  );
}

/**
 * Category rail plus a compact time filter (Any time · This weekend · Next week · a day). The day
 * is picked in a sheet, not an inline native input (design.md 2.7.6). Every change is a navigation
 * to a new URL (shareable, back-button safe); the controls update at once while the server renders
 * the new list. Labels arrive translated from the server page.
 */
export function DiscoverFilters({
  filters,
  categories,
  minDate,
  dateLabel,
  labels,
}: {
  filters: DiscoverFilters;
  categories: readonly FilterOption[];
  /** Today in Karachi, "YYYY-MM-DD": the earliest day worth picking. */
  minDate: string;
  /** The chosen day, formatted on the server ("Fri, 18 Dec"), or null. */
  dateLabel: string | null;
  labels: DiscoverFiltersLabels;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [shown, setShown] = useOptimistic(filters);
  const [dayOpen, setDayOpen] = useState(false);
  const [draftDay, setDraftDay] = useState(filters.date ?? "");

  function go(patch: Partial<DiscoverFilters>) {
    const next = withFilter(shown, patch);
    startTransition(() => {
      setShown(next);
      router.push(discoverHref(next), { scroll: false });
    });
  }

  const anyTime = !shown.when && !shown.date;

  return (
    <section aria-label={labels.group} aria-busy={pending} className="flex flex-col gap-3">
      <CategoryRail
        label={labels.categories}
        options={categories.map((c) => ({ value: c.slug, label: c.name }))}
        value={shown.category}
        onValueChange={(slug) => go({ category: slug })}
      />
      <div className="flex items-center gap-3">
        <div
          role="group"
          aria-label={labels.when}
          className="rail -mx-4 flex gap-1 px-4 lg:mx-0 lg:px-0"
        >
          <div className="flex gap-1 rounded-pill border border-line bg-surface p-1">
            <Segment
              selected={anyTime}
              onClick={() => (anyTime ? undefined : go({ when: null, date: null }))}
            >
              {labels.anyTime}
            </Segment>
            <Segment
              selected={shown.when === "weekend"}
              onClick={() => go({ when: shown.when === "weekend" ? null : "weekend" })}
            >
              {labels.weekend}
            </Segment>
            <Segment
              selected={shown.when === "next-week"}
              onClick={() => go({ when: shown.when === "next-week" ? null : "next-week" })}
            >
              {labels.nextWeek}
            </Segment>
            <LazySheet
              open={dayOpen}
              onOpenChange={(next) => {
                if (next) setDraftDay(shown.date ?? "");
                setDayOpen(next);
              }}
              title={labels.daySheet}
              trigger={
                <Segment selected={Boolean(shown.date)} icon={<CalendarDays className="size-4" />}>
                  {shown.date && shown.date === filters.date && dateLabel
                    ? dateLabel
                    : labels.pickDay}
                </Segment>
              }
              footer={
                <>
                  {shown.date ? (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setDayOpen(false);
                        go({ date: null });
                      }}
                    >
                      {labels.anyDay}
                    </Button>
                  ) : null}
                  <Button
                    disabled={!draftDay}
                    onClick={() => {
                      setDayOpen(false);
                      go({ date: draftDay || null });
                    }}
                  >
                    {labels.showDay}
                  </Button>
                </>
              }
            >
              <Input
                type="date"
                label={labels.date}
                hint={labels.dateHint}
                min={minDate}
                value={draftDay}
                onChange={(e) => setDraftDay(e.target.value)}
              />
            </LazySheet>
          </div>
        </div>
        <p
          role="status"
          className="flex shrink-0 items-center gap-2 text-caption text-muted empty:hidden"
        >
          {pending ? (
            <>
              <LoadingDots decorative size={18} />
              <span className="sr-only">{labels.updating}</span>
            </>
          ) : null}
        </p>
      </div>
    </section>
  );
}
