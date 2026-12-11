import { useTranslations } from "next-intl";
import { MARK, MARK_POSITIONS, markPoint } from "../brand/geometry";
import { cn } from "../lib/cn";

/** Visually hidden text from the catalog ("Loading"). Rendered only when no explicit label is given. */
export function LoadingText() {
  const t = useTranslations("ui");
  return <>{t("loading")}</>;
}

export interface LoadingDotsProps {
  /** px. Default 24. */
  size?: number;
  /** Announced to screen readers. Defaults to the catalog string `ui.loading`. */
  label?: string;
  /** Inside a button or another labelled element: no role="status", no announcement text. */
  decorative?: boolean;
  className?: string;
}

/**
 * The brand loader (design.md 2.2 Motion): the six-dot mark with the dots fading in sequence around the
 * circle. With `prefers-reduced-motion` the animation stops and the static mark remains.
 */
export function LoadingDots({ size = 24, label, decorative = false, className }: LoadingDotsProps) {
  const dots = (
    <svg
      viewBox={`0 0 ${MARK.viewBox} ${MARK.viewBox}`}
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      focusable="false"
      className="shrink-0"
    >
      {MARK_POSITIONS.map(({ angle, ring }, i) => {
        const { x, y } = markPoint(angle);
        const style = { animationDelay: `${i * 0.15}s` };
        return ring ? (
          <circle
            key={angle}
            cx={x}
            cy={y}
            r={MARK.ringOuterRadius - MARK.ringStroke / 2}
            stroke="var(--color-accent)"
            strokeWidth={MARK.ringStroke}
            className="animate-mahol-dot"
            style={style}
          />
        ) : (
          <circle
            key={angle}
            cx={x}
            cy={y}
            r={MARK.dotRadius}
            fill="currentColor"
            className="animate-mahol-dot"
            style={style}
          />
        );
      })}
    </svg>
  );

  if (decorative) return <span className={cn("inline-flex", className)}>{dots}</span>;
  return (
    <span role="status" className={cn("inline-flex items-center", className)}>
      {dots}
      <span className="sr-only">{label ?? <LoadingText />}</span>
    </span>
  );
}
