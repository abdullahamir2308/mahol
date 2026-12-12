import { useTranslations } from "next-intl";
import { cn } from "../lib/cn";
import { Skeleton } from "./skeleton";

export interface ProgressDotsProps {
  /** Step names, already translated, in order. */
  steps: readonly string[];
  /** 0-based index of the current step. */
  current: number;
  /** Name of the list (e.g. "Steps"). */
  label: string;
  /** Show the current step's name next to the dots. Default false (the page heading usually says it). */
  showName?: boolean;
  loading?: boolean;
  className?: string;
}

/**
 * Stepper in the six-dot motif (design.md 2.7.5): filled ink dots for done steps, the open orange ring for the current
 * one ("there's a spot for you"), small outlined dots for what's ahead. An ordered list with `aria-current="step"`, and
 * every dot has its step name for screen readers. Server-safe.
 */
export function ProgressDots({
  steps,
  current,
  label,
  showName = false,
  loading = false,
  className,
}: ProgressDotsProps) {
  const t = useTranslations("ui.progressDots");
  if (loading) return <Skeleton aria-hidden="true" className={cn("h-3 w-32", className)} />;
  if (steps.length === 0) return null;
  const at = Math.min(Math.max(0, current), steps.length - 1);
  return (
    <nav aria-label={label} className={cn("flex items-center gap-3", className)}>
      <ol className="flex items-center gap-2">
        {steps.map((name, index) => {
          const state = index < at ? "done" : index === at ? "current" : "todo";
          return (
            <li
              key={`${index}-${name}`}
              aria-current={state === "current" ? "step" : undefined}
              data-state={state}
              className="flex items-center"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "block rounded-pill transition-[width,background-color] duration-200 ease-out",
                  state === "done" && "size-2.5 bg-ink",
                  state === "current" && "size-3.5 border-[3px] border-accent",
                  state === "todo" && "size-2.5 border-2 border-muted",
                )}
              />
              <span className="sr-only">
                {t("step", { current: index + 1, total: steps.length, name })}
                {state === "done" ? ` (${t("done")})` : null}
              </span>
            </li>
          );
        })}
      </ol>
      {showName ? (
        <span aria-hidden="true" className="text-meta text-muted">
          {steps[at]}
        </span>
      ) : null}
    </nav>
  );
}
