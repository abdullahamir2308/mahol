import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Mark } from "../brand/mark";
import { cn } from "../lib/cn";

export interface EmptyStateProps {
  title: string;
  description?: string;
  /** Usually a Button or a link styled with buttonClassName(). "Empty states sell": offer the next step. */
  action?: ReactNode;
  /** Defaults to the six-dot mark (the "open spot" idea) in ink. */
  icon?: ReactNode;
  /** "error" uses an alert icon and role="alert". */
  tone?: "default" | "error";
  /** Heading level for the title. Default 2. */
  headingLevel?: 1 | 2 | 3 | 4;
  className?: string;
}

/** Server-safe (no client JS). Use ErrorState for a ready-made load failure with retry. */
export function EmptyState({
  title,
  description,
  action,
  icon,
  tone = "default",
  headingLevel = 2,
  className,
}: EmptyStateProps) {
  const Heading = `h${headingLevel}` as const;
  return (
    <div
      role={tone === "error" ? "alert" : undefined}
      className={cn("flex flex-col items-center gap-4 px-6 py-12 text-center", className)}
      data-tone={tone}
    >
      <div aria-hidden="true" className={cn("text-ink", tone === "error" && "text-accent-text")}>
        {icon ??
          (tone === "error" ? (
            <CircleAlert className="size-12" strokeWidth={1.5} />
          ) : (
            <Mark size={56} />
          ))}
      </div>
      <div className="flex max-w-xs flex-col gap-1.5">
        <Heading className="text-xl font-bold text-ink">{title}</Heading>
        {description ? <p className="text-base text-muted">{description}</p> : null}
      </div>
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
