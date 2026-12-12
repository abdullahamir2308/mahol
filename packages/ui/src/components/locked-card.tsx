import { Lock } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { SkeletonGroup, SkeletonText } from "./skeleton";

export interface LockedCardProps {
  /** The one sentence: what is hidden and why ("The exact meeting point is shared with people who are going."). */
  title: string;
  /** Optional second line. */
  description?: string;
  /** The next step: a link or button ("Sign in to join"). */
  action?: ReactNode;
  /** Defaults to a lock. */
  icon?: ReactNode;
  /** Heading level when the sentence is the page's main message (restricted plans use 1). Default: a paragraph. */
  headingLevel?: 1 | 2 | 3;
  /** "inline" sits in a page section; "page" is the centred state for a whole restricted page. */
  variant?: "inline" | "page";
  loading?: boolean;
  className?: string;
}

/**
 * Privacy as a designed state (design.md 2.7.1 #3): an icon, one calm sentence and the next step. Used for the
 * members-only meeting point, restricted women-only/men-only plans and hidden profiles. Server-safe.
 */
export function LockedCard({
  title,
  description,
  action,
  icon,
  headingLevel,
  variant = "inline",
  loading = false,
  className,
}: LockedCardProps) {
  if (loading) {
    return (
      <SkeletonGroup className={cn("rounded-card border border-line bg-surface p-4", className)}>
        <SkeletonText lines={2} />
      </SkeletonGroup>
    );
  }
  const Title = headingLevel ? (`h${headingLevel}` as const) : "p";
  const page = variant === "page";
  return (
    <div
      data-locked=""
      className={cn(
        "flex gap-4 rounded-card border border-line bg-surface",
        page ? "flex-col items-center p-6 text-center" : "items-start p-4",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-pill bg-sand text-ink",
          page ? "size-14" : "size-10",
        )}
      >
        {icon ?? <Lock className={page ? "size-6" : "size-5"} />}
      </span>
      <div className={cn("flex min-w-0 flex-col gap-1", page && "items-center")}>
        <Title
          className={cn("break-words text-ink", page ? "text-heading" : "text-body font-medium")}
        >
          {title}
        </Title>
        {description ? <p className="text-meta break-words text-muted">{description}</p> : null}
        {action ? <div className={cn(page ? "mt-4" : "mt-3")}>{action}</div> : null}
      </div>
    </div>
  );
}
