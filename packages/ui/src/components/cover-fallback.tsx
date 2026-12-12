import { MARK, MARK_POSITIONS, markPoint } from "../brand/geometry";
import { cn } from "../lib/cn";
import { CategoryIcon, categoryTintClass } from "./category";

export interface CategoryFallbackCoverProps {
  /** Category slug (`categories.slug`): picks the tint and the line icon. Unknown or missing: sand + sparkle. */
  categorySlug?: string | null;
  /** Accessible name. Omit when the cover is decorative (the plan title sits next to it). */
  label?: string;
  /** "lg" for heroes (48px icon, design.md 2.7.4), "sm" for 64px thumbnails. */
  size?: "sm" | "lg";
  className?: string;
}

/**
 * The brand fallback cover (design.md 2.7.4): the category tint, the category's line icon in ink and the six-dot ring
 * motif in the bottom-end corner. Built only from brand elements, so a missing or restricted photo never looks broken.
 * Server-safe. Fills its parent (give the parent the aspect ratio and radius).
 */
export function CategoryFallbackCover({
  categorySlug,
  label,
  size = "lg",
  className,
}: CategoryFallbackCoverProps) {
  return (
    <div
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-cover="fallback"
      className={cn(
        "relative flex size-full items-center justify-center overflow-hidden text-ink",
        categoryTintClass(categorySlug),
        className,
      )}
    >
      <CategoryIcon
        slug={categorySlug}
        strokeWidth={1.5}
        className={size === "lg" ? "size-12" : "size-7"}
      />
      {size === "lg" ? (
        // The mark's dots as a quiet ring motif, cropped by the corner. Ink at low contrast: decoration only.
        <svg
          viewBox={`0 0 ${MARK.viewBox} ${MARK.viewBox}`}
          aria-hidden="true"
          focusable="false"
          className="absolute -end-6 -bottom-6 size-28 text-ink/15"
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
                fill="none"
              />
            ) : (
              <circle key={angle} cx={x} cy={y} r={MARK.dotRadius} fill="currentColor" />
            );
          })}
        </svg>
      ) : null}
    </div>
  );
}
