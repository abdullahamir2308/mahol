"use server";

import { enforceAccountGate } from "@/lib/auth-profile-enforce";
import { logger, withActionContext } from "@/lib/log";
import { decodeCursor } from "@mahol/db";
import { getLocale } from "next-intl/server";
import { feedGroups } from "./_components/feed";
import type { FeedGroup } from "./_components/plan-list";
import { loadDiscoverContext, loadPlansPage } from "./_lib/data";
import { parseDiscoverFilters } from "./_lib/filters";
import { getViewer } from "./_lib/session";

export type LoadMoreResult =
  { ok: true; groups: FeedGroup[]; nextCursor: string | null } | { ok: false };

/**
 * "Show more plans": the next page for the same filters, already rendered on the server. `query` is the
 * page's own query string and `cursor` an opaque cursor from the previous page; both are untrusted input
 * and re-validated here. Runs as the signed-in user, so audience rules apply exactly as on the page.
 */
export const loadMorePlans = withActionContext(
  "discoverLoadMore",
  async (query: string, cursor: string): Promise<LoadMoreResult> => {
    if (typeof query !== "string" || query.length > 300) return { ok: false };
    // An invalid cursor would restart the list from the top and repeat cards: refuse instead.
    if (typeof cursor !== "string" || decodeCursor(cursor) === null) return { ok: false };

    const { supabase, user } = await getViewer();
    if (!user) return { ok: false };
    await enforceAccountGate();

    const filters = parseDiscoverFilters(Object.fromEntries(new URLSearchParams(query)));
    const locale = await getLocale();

    try {
      const context = await loadDiscoverContext(supabase, user.id, locale, filters);
      const page = await loadPlansPage(supabase, context, filters, cursor);
      return {
        ok: true,
        nextCursor: page.nextCursor,
        groups: await feedGroups(page.items, {
          hosts: page.hosts,
          city: context.city,
          categories: context.categories,
        }),
      };
    } catch (error) {
      logger.error("discover: loading more plans failed", { error });
      return { ok: false };
    }
  },
);
