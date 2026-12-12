import { coverSource } from "@/lib/covers/image";
import { libraryPhoto } from "@/lib/covers/resolve";
import { CoverImage, Mark } from "@mahol/ui";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { LanguageSwitcher } from "../../(shell)/_components/language-switcher";

/** The desktop collage: one tall photo and two stacked ones, from the curated library. */
const COLLAGE = ["travel-trips/1", "sports/4", "womens-circles/1"] as const;
const COLLAGE_SIZES = "(min-width: 1024px) 30vw, 1px";

function collageTile(id: string) {
  const photo = libraryPhoto(id);
  const [slug] = id.split("/");
  if (!photo || !slug) return null;
  return {
    id,
    slug,
    color: photo.color,
    image: coverSource(
      { kind: "library", slug, n: photo.n, color: photo.color, alt: photo.alt, auto: false },
      COLLAGE_SIZES,
    ),
  };
}

/**
 * Frame for sign-in and onboarding (design.md 2.7.6 S2/S3): mark (home link), language switch and a
 * calm single column. On desktop the column sits at the start and a photo collage fills the end side.
 */
export async function AuthFrame({ children }: { children: ReactNode }) {
  const t = await getTranslations("shell");
  const brand = (await getTranslations("brand"))("name");
  const tiles = COLLAGE.map(collageTile).filter((tile) => tile !== null);
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col lg:grid lg:max-w-none lg:grid-cols-2">
      <div className="flex min-h-dvh flex-col lg:mx-auto lg:w-full lg:max-w-[30rem] lg:px-8">
        <header className="flex items-center justify-between px-4 py-2 lg:px-0 lg:py-4">
          <Link
            href="/"
            aria-label={t("homeLabel", { brand })}
            className="flex size-11 items-center justify-center rounded-pill"
          >
            <Mark size={28} />
          </Link>
          <LanguageSwitcher />
        </header>
        <main id="main" className="flex flex-1 flex-col px-4 pt-4 pb-10 lg:justify-center lg:px-0">
          {children}
        </main>
      </div>
      <div aria-hidden="true" className="hidden p-4 lg:block">
        <div className="sticky top-4 grid h-[calc(100dvh-2rem)] grid-cols-2 grid-rows-2 gap-4">
          {tiles.map((tile, i) => (
            <CoverImage
              key={tile.id}
              image={tile.image}
              color={tile.color}
              categorySlug={tile.slug}
              sizes={COLLAGE_SIZES}
              className={i === 0 ? "row-span-2 h-full rounded-hero" : "h-full rounded-hero"}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
