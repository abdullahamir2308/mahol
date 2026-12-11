import type { SVGProps } from "react";
import { cn } from "../lib/cn";
import { MARK, MARK_POSITIONS, markPoint } from "./geometry";

export interface MarkProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  /** CSS size in px. The mark is square. Default 28 (app top bar uses 24-28px). */
  size?: number;
  /** Accessible name. Omit when the mark sits next to the brand name (it is then decorative). */
  label?: string;
  /** Dot colour. Default follows `currentColor` (ink on cream). The ring is always accent. */
  className?: string;
}

/** The six-dot mark: five solid dots and one open accent ring. Inline SVG, no network request. */
export function Mark({ size = 28, label, className, ...rest }: MarkProps) {
  return (
    <svg
      viewBox={`0 0 ${MARK.viewBox} ${MARK.viewBox}`}
      width={size}
      height={size}
      fill="none"
      className={cn("shrink-0", className)}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      {...rest}
    >
      {MARK_POSITIONS.map(({ angle, ring }) => {
        const { x, y } = markPoint(angle);
        return ring ? (
          <circle
            key={angle}
            cx={x}
            cy={y}
            r={MARK.ringOuterRadius - MARK.ringStroke / 2}
            stroke="var(--color-accent)"
            strokeWidth={MARK.ringStroke}
          />
        ) : (
          <circle key={angle} cx={x} cy={y} r={MARK.dotRadius} fill="currentColor" />
        );
      })}
    </svg>
  );
}
