"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { CategoryFallbackCover } from "./cover-fallback";

/**
 * A resolved cover photo, ready for an <img>. Resolution (host upload, then the curated library preset, then the
 * brand fallback) happens in the app, which knows the storage host and the library manifest; it passes `null` when the
 * plan has no photo to show (restricted plans, unknown category).
 */
export interface CoverSource {
  src: string;
  /** Width descriptors of the pre-sized variants (or the image optimiser's widths). */
  srcSet?: string;
  /** Intrinsic size of `src`, so the browser reserves the box and nothing shifts. */
  width: number;
  height: number;
  /** CSS object-position (physical percentages), for a host's not-yet-uploaded crop preview. Default centred. */
  position?: { x: number; y: number };
}

export interface CoverImageProps {
  image: CoverSource | null;
  /** Dominant colour (`#RRGGBB`), shown while the photo loads and faded out under it. */
  color?: string | null;
  /** Picks the fallback's tint and icon. */
  categorySlug?: string | null;
  /** Empty (default) when the title is next to the photo: covers are decorative there. */
  alt?: string;
  /** The `sizes` attribute for the srcSet, e.g. "(min-width: 1024px) 384px, 100vw". */
  sizes?: string;
  /** The plan hero (LCP): eager, high fetch priority, no fade. Everything else is lazy. */
  priority?: boolean;
  /** Fallback icon size: "sm" for 64px thumbnails. */
  fallbackSize?: "sm" | "lg";
  /** Aspect ratio and radius go here, e.g. "aspect-[4/3] rounded-card". */
  className?: string;
  /** Overlays (audience pill, date tile, buttons). Positioned with logical insets so they mirror in RTL. */
  children?: ReactNode;
}

/**
 * Cover photo with a colour placeholder, a 200ms fade-in, `sizes`/`srcSet`, and the brand fallback when there is no
 * photo or it fails to load. The image is painted from the server HTML (no hidden-until-hydrated photo, so the LCP is
 * not delayed); only photos that are still loading when the page hydrates fade in.
 */
export function CoverImage({
  image,
  color,
  categorySlug,
  alt = "",
  sizes,
  priority = false,
  fallbackSize = "lg",
  className,
  children,
}: CoverImageProps) {
  const ref = useRef<HTMLImageElement>(null);
  const [loading, setLoading] = useState(false);
  // The src that failed; a new src gets a fresh try.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = image?.src ?? null;

  // After hydration: a photo that is still downloading starts transparent and fades in on load; one that already
  // failed (before React could listen) switches to the fallback.
  useLayoutEffect(() => {
    const img = ref.current;
    if (!img || priority) return;
    if (!img.complete) setLoading(true);
    else if (img.naturalWidth === 0) setFailedSrc(src);
  }, [src, priority]);

  const showImage = image !== null && failedSrc !== src;

  return (
    <div
      className={cn("relative isolate overflow-hidden bg-sand", className)}
      style={color && showImage ? { backgroundColor: color } : undefined}
      data-cover-state={showImage ? "photo" : "fallback"}
    >
      {showImage ? (
        <img
          ref={ref}
          src={image.src}
          srcSet={image.srcSet}
          sizes={image.srcSet ? sizes : undefined}
          width={image.width}
          height={image.height}
          alt={alt}
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : undefined}
          decoding={priority ? "sync" : "async"}
          onLoad={() => setLoading(false)}
          onError={() => {
            setLoading(false);
            setFailedSrc(src);
          }}
          style={
            image.position
              ? { objectPosition: `${image.position.x}% ${image.position.y}%` }
              : undefined
          }
          className={cn(
            "absolute inset-0 size-full object-cover",
            !priority && "fade-image",
            loading ? "opacity-0" : "opacity-100",
          )}
        />
      ) : (
        <CategoryFallbackCover
          categorySlug={categorySlug}
          size={fallbackSize}
          label={alt || undefined}
          className="absolute inset-0"
        />
      )}
      {children}
    </div>
  );
}
