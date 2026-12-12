"use client";

import { Button } from "@mahol/ui";
import { Fragment, useState, type ReactNode } from "react";
import { loadMorePlans } from "../actions";

export interface PlanListLabels {
  list: string;
  loadMore: string;
  loadingMore: string;
  loadError: string;
  retry: string;
}

/** One day of the feed, rendered on the server: its header text and its `<li>` cards. */
export interface FeedGroup {
  key: string;
  label: string;
  items: ReactNode;
}

/** Appends a page of day groups, merging a day that continues from the previous page. */
export function mergeGroups(
  current: readonly { key: string; label: string; items: ReactNode[] }[],
  next: readonly FeedGroup[],
) {
  const out = current.map((g) => ({ ...g, items: [...g.items] }));
  for (const group of next) {
    const last = out.at(-1);
    if (last && last.key === group.key) last.items.push(group.items);
    else out.push({ key: group.key, label: group.label, items: [group.items] });
  }
  return out;
}

/**
 * The Discover feed grouped by day, with sticky day headers, plus "Show more plans". The first page
 * arrives as server-rendered groups; each further page is rendered on the server by the
 * `loadMorePlans` action and merged in here. Remount it with a new `key` when the filters change.
 */
export function PlanList({
  query,
  initialGroups,
  initialCursor,
  labels,
}: {
  /** The page's query string (filters), re-validated on the server. */
  query: string;
  initialGroups: readonly FeedGroup[];
  initialCursor: string | null;
  labels: PlanListLabels;
}) {
  const [groups, setGroups] = useState(() => mergeGroups([], initialGroups));
  const [cursor, setCursor] = useState(initialCursor);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");

  async function loadMore() {
    if (!cursor || status === "loading") return;
    setStatus("loading");
    try {
      const result = await loadMorePlans(query, cursor);
      if (!result.ok) {
        setStatus("error");
        return;
      }
      setGroups((all) => mergeGroups(all, result.groups));
      setCursor(result.nextCursor);
      setStatus("idle");
    } catch {
      setStatus("error");
    }
  }

  return (
    <>
      <div role="region" aria-label={labels.list} className="flex flex-col gap-8 lg:gap-12">
        {groups.map((group) => {
          const id = `day-${group.key}`;
          return (
            <section key={group.key} aria-labelledby={id} className="flex flex-col gap-3">
              <h2
                id={id}
                className="sticky top-0 z-20 -mx-4 bg-canvas/95 px-4 py-2 text-heading backdrop-blur lg:top-16 lg:mx-0 lg:px-0"
              >
                {group.label}
              </h2>
              <ul
                aria-labelledby={id}
                className="grid grid-cols-1 gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 lg:gap-x-6"
              >
                {group.items.map((items, i) => (
                  <Fragment key={i}>{items}</Fragment>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <div className="flex flex-col items-center gap-3 py-8">
        <p role="status" className="sr-only">
          {status === "loading" ? labels.loadingMore : ""}
        </p>
        {status === "error" ? (
          <p role="alert" className="text-body text-accent-text">
            {labels.loadError}
          </p>
        ) : null}
        {cursor ? (
          <Button variant="secondary" loading={status === "loading"} onClick={loadMore}>
            {status === "error" ? labels.retry : labels.loadMore}
          </Button>
        ) : null}
      </div>
    </>
  );
}
