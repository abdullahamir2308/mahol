import { cn } from "@mahol/ui";
import type { ReactNode } from "react";

/** The white card every list row and panel in the console uses. */
export function Card({
  children,
  className,
  ...rest
}: { children: ReactNode; className?: string } & Record<`data-${string}`, string | undefined>) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-card border border-line bg-surface p-4",
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

/** A label and its value, stacked: the small facts on a card. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-caption text-muted">{label}</dt>
      <dd className="text-body break-words">{children}</dd>
    </div>
  );
}
