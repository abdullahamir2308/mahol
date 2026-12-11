import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../lib/cn";
import { LoadingText } from "./loading-dots";

/** A placeholder block (sand). Decorative: wrap groups in <SkeletonGroup> so loading is announced once. */
export function Skeleton({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-mahol-pulse rounded-input bg-sand", className)}
      {...rest}
    />
  );
}

/** Several text-line placeholders; the last line is shorter. */
export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("flex flex-col gap-2", className)}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton
          key={i}
          className="h-4"
          style={{ inlineSize: i === lines - 1 && lines > 1 ? "60%" : "100%" }}
        />
      ))}
    </div>
  );
}

/** Marks a region as loading for assistive tech (one polite "Loading" announcement). */
export function SkeletonGroup({
  children,
  label,
  className,
}: {
  children: ReactNode;
  /** Defaults to the catalog string `ui.loading`. */
  label?: string;
  className?: string;
}) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{label ?? <LoadingText />}</span>
      {children}
    </div>
  );
}
