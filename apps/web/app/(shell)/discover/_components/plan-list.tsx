"use client";

import { Button } from "@mahol/ui";
import { useState, type ReactNode } from "react";
import { loadMorePlans } from "../actions";

export interface PlanListLabels {
  list: string;
  loadMore: string;
  loadingMore: string;
  loadError: string;
  retry: string;
}

/**
 * The plan list plus "Show more plans". The first page arrives as server-rendered `children` (list
 * items); each further page is rendered on the server by the `loadMorePlans` action and appended here.
 * Remount it with a new `key` when the filters change so the appended pages reset.
 */
export function PlanList({
  query,
  initialCursor,
  labels,
  children,
}: {
  /** The page's query string (filters), re-validated on the server. */
  query: string;
  initialCursor: string | null;
  labels: PlanListLabels;
  children: ReactNode;
}) {
  const [pages, setPages] = useState<ReactNode[]>([]);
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
      setPages((all) => [...all, result.items]);
      setCursor(result.nextCursor);
      setStatus("idle");
    } catch {
      setStatus("error");
    }
  }

  return (
    <>
      <ul aria-label={labels.list} className="flex flex-col gap-4">
        {children}
        {pages.map((items, index) => (
          <ListPage key={index}>{items}</ListPage>
        ))}
      </ul>
      <div className="flex flex-col items-center gap-3 py-6">
        <p role="status" className="sr-only">
          {status === "loading" ? labels.loadingMore : ""}
        </p>
        {status === "error" ? (
          <p role="alert" className="text-base text-accent-text">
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

/** Appended pages are `<li>` fragments; this keeps them direct children of the list. */
function ListPage({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
