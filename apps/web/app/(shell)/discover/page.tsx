import { logger } from "@/lib/log";
import { pickMessages, TIME_ZONE } from "@mahol/i18n";
import { buttonClassName, EmptyState, PlanCard, PlanCardSkeleton } from "@mahol/ui";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getFormatter, getLocale, getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import { Suspense } from "react";
import { CityPicker } from "./_components/city-picker";
import { DiscoverFilters } from "./_components/discover-filters";
import { feedGroups } from "./_components/feed";
import { discoverCardProps } from "./_components/plan-items";
import { PlanList } from "./_components/plan-list";
import { fillingFast } from "./_lib/day-groups";
import { karachiDate } from "./_lib/date-range";
import { loadDiscoverContext, loadPlansPage, type DiscoverContext } from "./_lib/data";
import {
  clearFilters,
  discoverHref,
  hasActiveFilters,
  parseDiscoverFilters,
  serializeFilters,
  type DiscoverFilters as Filters,
  type RawSearchParams,
} from "./_lib/filters";
import { requireViewer } from "./_lib/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("discover"))("title") };
}

export default async function DiscoverPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const filters = parseDiscoverFilters(await searchParams);
  const { supabase, user } = await requireViewer(discoverHref(filters));
  const locale = await getLocale();
  const [t, messages, format, context] = await Promise.all([
    getTranslations("discover"),
    getMessages(),
    getFormatter(),
    loadDiscoverContext(supabase, user.id, locale, filters),
  ]);
  const { city } = context;
  const dateLabel = filters.date
    ? format.dateTime(new Date(`${filters.date}T12:00:00+05:00`), {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: TIME_ZONE,
      })
    : null;
  const headingKey = filters.date
    ? "headingDate"
    : filters.when === "weekend"
      ? "headingWeekend"
      : filters.when === "next-week"
        ? "headingNextWeek"
        : "heading";

  return (
    // Sheets and the category rail read their chrome text from `ui.*`.
    <NextIntlClientProvider messages={pickMessages(messages, ["ui"])}>
      <div className="flex flex-col gap-5 lg:gap-6">
        <h1 className="pt-2 text-title text-balance lg:pt-0">
          {city
            ? t.rich(headingKey, {
                date: dateLabel ?? "",
                city: city.name,
                picker: (chunks) => (
                  <CityPicker
                    cities={context.cities}
                    current={city.slug}
                    filters={filters}
                    title={t("cityPicker.title")}
                    hint={t("cityPicker.hint")}
                  >
                    {chunks}
                  </CityPicker>
                ),
              })
            : t("title")}
        </h1>

        {city ? (
          <DiscoverFilters
            filters={filters}
            categories={context.categories}
            minDate={karachiDate(new Date())}
            dateLabel={dateLabel}
            labels={{
              group: t("filters.label"),
              categories: t("filters.categories"),
              when: t("filters.when"),
              anyTime: t("filters.anyTime"),
              weekend: t("filters.weekend"),
              nextWeek: t("filters.nextWeek"),
              pickDay: t("filters.pickDay"),
              daySheet: t("filters.daySheet"),
              date: t("filters.date"),
              dateHint: t("filters.dateHint"),
              anyDay: t("filters.anyDay"),
              showDay: t("filters.showDay"),
              updating: t("filters.updating"),
            }}
          />
        ) : null}

        <div className="mt-1">
          {/* Filters paint first; the plans stream in behind skeletons. */}
          <Suspense fallback={<ResultsSkeleton />}>
            <Results
              supabase={supabase}
              context={context}
              filters={filters}
              query={serializeFilters(filters)}
            />
          </Suspense>
        </div>
      </div>
    </NextIntlClientProvider>
  );
}

async function Results({
  supabase,
  context,
  filters,
  query,
}: {
  supabase: Awaited<ReturnType<typeof requireViewer>>["supabase"];
  context: DiscoverContext;
  filters: Filters;
  query: string;
}) {
  const t = await getTranslations("discover");
  let page;
  try {
    page = await loadPlansPage(supabase, context, filters, null);
  } catch (error) {
    logger.error("discover: loading plans failed", { error });
    const ui = await getTranslations("ui.emptyState");
    return (
      <EmptyState
        tone="error"
        title={ui("errorTitle")}
        description={ui("errorDescription")}
        action={
          <Link href={discoverHref(filters)} className={buttonClassName({ variant: "secondary" })}>
            {ui("retry")}
          </Link>
        }
      />
    );
  }

  if (page.items.length === 0) {
    const filtered = hasActiveFilters(filters);
    return (
      <EmptyState
        className="py-12"
        title={filtered ? t("empty.filteredTitle") : t("empty.title")}
        description={
          filtered
            ? t("empty.filteredDescription")
            : t("empty.description", { city: context.city?.name ?? "" })
        }
        action={
          <div className="flex flex-col items-center gap-3 sm:flex-row">
            <Link href="/create" className={buttonClassName()}>
              {t("empty.host")}
            </Link>
            {filtered ? (
              <Link
                href={discoverHref(clearFilters(filters))}
                className={buttonClassName({ variant: "secondary" })}
              >
                {t("empty.clear")}
              </Link>
            ) : null}
          </div>
        }
      />
    );
  }

  const cardContext = { hosts: page.hosts, city: context.city, categories: context.categories };
  // Only on the unfiltered feed: with a filter the list is short and focused already.
  const fast = hasActiveFilters(filters) ? [] : fillingFast(page.items);
  const groups = await feedGroups(page.items, cardContext, { priorityFirst: fast.length === 0 });

  return (
    <div className="flex flex-col gap-8 lg:gap-12">
      {fast.length > 0 ? (
        <section aria-labelledby="filling-fast" className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="filling-fast" className="text-heading">
              {t("fillingFast.title")}
            </h2>
            <p className="text-meta text-muted">{t("fillingFast.description")}</p>
          </div>
          <ul className="rail -mx-4 flex gap-4 px-4 lg:mx-0 lg:grid lg:grid-cols-3 lg:gap-6 lg:px-0">
            {fast.slice(0, 3).map((plan, i) => (
              <li key={plan.id} className="w-[82%] shrink-0 snap-start sm:w-[45%] lg:w-auto">
                <PlanCard
                  {...discoverCardProps(plan, cardContext, {
                    priority: i === 0,
                    sizes: "(min-width: 1024px) 360px, 82vw",
                  })}
                  headingLevel={3}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* `key`: a new filter set starts a new list (drops any "show more" pages from the old one). */}
      <PlanList
        key={query}
        query={query}
        initialGroups={groups}
        initialCursor={page.nextCursor}
        labels={{
          list: t("list.label"),
          loadMore: t("list.loadMore"),
          loadingMore: t("list.loadingMore"),
          loadError: t("list.loadError"),
          retry: t("list.retry"),
        }}
      />
    </div>
  );
}

function ResultsSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 lg:gap-x-6">
      <PlanCardSkeleton />
      <PlanCardSkeleton />
      <PlanCardSkeleton />
    </div>
  );
}
