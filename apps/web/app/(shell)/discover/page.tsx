import { logger } from "@/lib/log";
import { pickMessages } from "@mahol/i18n";
import { buttonClassName, EmptyState, PlanCardSkeleton } from "@mahol/ui";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import { Suspense } from "react";
import { DiscoverFilters } from "./_components/discover-filters";
import { PlanItems } from "./_components/plan-items";
import { PlanList } from "./_components/plan-list";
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
  const [t, messages, context] = await Promise.all([
    getTranslations("discover"),
    getMessages(),
    loadDiscoverContext(supabase, user.id, locale, filters),
  ]);
  const { city } = context;

  return (
    <>
      <h1 className="py-2 text-2xl font-bold">
        {city ? t("heading", { city: city.name }) : t("title")}
      </h1>

      {/* Select and Button read their own chrome text from `ui.*`, so the interactive parts get that namespace. */}
      <NextIntlClientProvider messages={pickMessages(messages, ["ui"])}>
        {city ? (
          <DiscoverFilters
            filters={filters}
            citySlug={city.slug}
            cities={context.cities}
            categories={context.categories}
            minDate={karachiDate(new Date())}
            labels={{
              group: t("filters.label"),
              city: t("filters.city"),
              categories: t("filters.categories"),
              when: t("filters.when"),
              weekend: t("filters.weekend"),
              nextWeek: t("filters.nextWeek"),
              date: t("filters.date"),
              dateHint: t("filters.dateHint"),
              updating: t("filters.updating"),
            }}
          />
        ) : null}

        <div className="mt-6">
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
      </NextIntlClientProvider>
    </>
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
        title={filtered ? t("empty.filteredTitle") : t("empty.title")}
        description={
          filtered
            ? t("empty.filteredDescription")
            : t("empty.description", { city: context.city?.name ?? "" })
        }
        action={
          <div className="flex flex-col items-center gap-3">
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

  return (
    // `key`: a new filter set starts a new list (drops any "show more" pages from the old one).
    <PlanList
      key={query}
      query={query}
      initialCursor={page.nextCursor}
      labels={{
        list: t("list.label"),
        loadMore: t("list.loadMore"),
        loadingMore: t("list.loadingMore"),
        loadError: t("list.loadError"),
        retry: t("list.retry"),
      }}
    >
      <PlanItems
        plans={page.items}
        hosts={page.hosts}
        city={context.city}
        categories={context.categories}
      />
    </PlanList>
  );
}

function ResultsSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <PlanCardSkeleton />
      <PlanCardSkeleton />
      <PlanCardSkeleton />
    </div>
  );
}
