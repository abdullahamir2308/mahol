import { Bike, Coffee, Gamepad2, Mountain, Rocket, Sparkles, Volleyball } from "lucide-react";
import type { ComponentType, SVGProps } from "react";
import { CATEGORY_TINT_BY_SLUG, type CategoryTintKey } from "../../tokens";
import { cn } from "../lib/cn";

type Icon = ComponentType<SVGProps<SVGSVGElement> & { size?: number | string }>;

/** One line icon per launch category (design.md 2.7.4). Unknown categories get a neutral sparkle. */
const ICONS: Record<CategoryTintKey, Icon> = {
  sports: Volleyball,
  travel: Mountain,
  tech: Rocket,
  gaming: Gamepad2,
  bikes: Bike,
  womens: Coffee,
};

/**
 * Static class names (Tailwind only generates classes it can see in the source, so these are spelled out).
 * Unknown categories sit on `sand`.
 */
const TINT_BG: Record<CategoryTintKey, string> = {
  sports: "bg-cat-sports",
  travel: "bg-cat-travel",
  tech: "bg-cat-tech",
  gaming: "bg-cat-gaming",
  bikes: "bg-cat-bikes",
  womens: "bg-cat-womens",
};

export function categoryTintKey(slug: string | null | undefined): CategoryTintKey | null {
  return (slug && CATEGORY_TINT_BY_SLUG[slug]) || null;
}

/** `bg-cat-*` for a category slug, or `bg-sand`. */
export function categoryTintClass(slug: string | null | undefined): string {
  const key = categoryTintKey(slug);
  return key ? TINT_BG[key] : "bg-sand";
}

export function categoryIcon(slug: string | null | undefined): Icon {
  const key = categoryTintKey(slug);
  return key ? ICONS[key] : Sparkles;
}

/** The category's line icon in ink. Decorative: the category name is always written next to it. */
export function CategoryIcon({
  slug,
  className,
  strokeWidth,
}: {
  slug: string | null | undefined;
  className?: string;
  strokeWidth?: number;
}) {
  const props = {
    "aria-hidden": true,
    className: cn("size-5 shrink-0", className),
    strokeWidth,
  } as const;
  switch (categoryTintKey(slug)) {
    case "sports":
      return <Volleyball {...props} />;
    case "travel":
      return <Mountain {...props} />;
    case "tech":
      return <Rocket {...props} />;
    case "gaming":
      return <Gamepad2 {...props} />;
    case "bikes":
      return <Bike {...props} />;
    case "womens":
      return <Coffee {...props} />;
    default:
      return <Sparkles {...props} />;
  }
}

/** Tinted circle with the category icon: the leading element of category chips (CategoryRail, interests). */
export function CategoryIconCircle({
  slug,
  size = "md",
  className,
}: {
  slug: string | null | undefined;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-pill text-ink",
        categoryTintClass(slug),
        size === "sm" ? "size-7" : "size-8",
        className,
      )}
    >
      <CategoryIcon slug={slug} className={size === "sm" ? "size-4" : "size-[18px]"} />
    </span>
  );
}
