import type { ReactElement } from "react";
import { cn } from "../lib/cn";
import { MARK, MARK_POSITIONS, markPoint } from "./geometry";

export type DotMotifStep = "find" | "request" | "show";

export interface DotMotifProps {
  /** Which step of "How it works" the drawing tells. */
  step: DotMotifStep;
  /** CSS size in px (square). Default 96. */
  size?: number;
  className?: string;
}

const R = MARK.dotRadius;
const RING_R = MARK.ringOuterRadius - MARK.ringStroke / 2;

function ring(x: number, y: number, key?: string | number, r = RING_R): ReactElement {
  return (
    <circle
      key={key}
      cx={x}
      cy={y}
      r={r}
      stroke="var(--color-accent)"
      strokeWidth={MARK.ringStroke}
    />
  );
}

/**
 * "How it works" illustrations (design.md 2.7.6 S1), drawn only from the brand mark: its six-dot
 * hexagon and the one open accent ring. Find a plan: a grid of plans, one with an open spot. Request a
 * spot: a dot on its way to the open ring. Show up: the circle closes. Decorative (aria-hidden).
 */
export function DotMotif({ step, size = 96, className }: DotMotifProps) {
  let body: ReactElement;
  if (step === "find") {
    // A grid of plans (dots); one has an open spot.
    const cells = [40, 130, 220];
    body = (
      <g>
        {cells.flatMap((y) =>
          cells.map((x) =>
            x === 220 && y === 40 ? (
              ring(x, y, `${x}-${y}`)
            ) : (
              <circle key={`${x}-${y}`} cx={x} cy={y} r={R} fill="currentColor" opacity={0.28} />
            ),
          ),
        )}
      </g>
    );
  } else if (step === "request") {
    const target = markPoint(-30);
    body = (
      <g>
        {MARK_POSITIONS.map(({ angle, ring: isRing }) => {
          const { x, y } = markPoint(angle);
          return isRing ? (
            ring(x, y, angle)
          ) : (
            <circle key={angle} cx={x} cy={y} r={R} fill="currentColor" opacity={0.28} />
          );
        })}
        {/* The newcomer and its short dotted trail, heading for the open spot. */}
        <circle cx={target.x + 6} cy={target.y - 66} r={R * 0.8} fill="currentColor" />
        <circle cx={target.x + 40} cy={target.y - 80} r={6} fill="currentColor" opacity={0.5} />
        <circle cx={target.x + 60} cy={target.y - 86} r={4} fill="currentColor" opacity={0.3} />
      </g>
    );
  } else {
    body = (
      <g>
        {MARK_POSITIONS.map(({ angle, ring: isRing }) => {
          const { x, y } = markPoint(angle);
          return (
            <g key={angle}>
              <circle cx={x} cy={y} r={R} fill="currentColor" />
              {/* The spot that was open is taken: the ring now circles a dot. */}
              {isRing ? ring(x, y, undefined, R + 12) : null}
            </g>
          );
        })}
      </g>
    );
  }
  return (
    <svg
      viewBox={`-20 -20 ${MARK.viewBox + 40} ${MARK.viewBox + 40}`}
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cn("shrink-0 text-ink", className)}
    >
      {body}
    </svg>
  );
}
