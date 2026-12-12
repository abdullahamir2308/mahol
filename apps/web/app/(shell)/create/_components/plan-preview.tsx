"use client";

import { perPersonCost, type PlanAudienceChoice } from "@mahol/core";
import { CoverImage, Mark, PlanCard, SpotsMeter, type CoverSource } from "@mahol/ui";
import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { TIME_ZONE } from "@mahol/i18n";

export interface PreviewInput {
  title: string;
  startsAt: string | null;
  area: string;
  city: string;
  categoryName?: string;
  categorySlug: string | null;
  audience: PlanAudienceChoice | null;
  capacity: number | null;
  spotsTaken: number;
  costTotal: number | null;
  cover: { image: CoverSource | null; color: string | null };
  /** Server time: the placeholder date before the host picks one (same on server and client). */
  nowIso: string;
}

/** The card is a picture of what Discover will show: it doesn't link anywhere. */
function Inert({ children, className }: { children?: ReactNode; className?: string }) {
  return <span className={className}>{children}</span>;
}

/**
 * Live preview for S6 (design.md 2.7.1 #4): the exact Discover card the plan will get, and how the
 * link looks when shared on WhatsApp (the OG image layout: photo at the start, text on cream at
 * the end, the spots meter).
 */
export function PlanPreview({
  input,
  withOg = false,
  compact = false,
}: {
  input: PreviewInput;
  withOg?: boolean;
  /** Smaller card for the share sheet. */
  compact?: boolean;
}) {
  const t = useTranslations("create.preview");
  const format = useFormatter();
  const capacity = input.capacity ?? 0;
  const cost = perPersonCost(input.costTotal ?? 0, input.capacity);
  const title = input.title.trim() || t("untitled");
  const startsAt = input.startsAt ?? input.nowIso;

  return (
    <div className="flex flex-col gap-5" aria-label={t("label")} role="group">
      <div className={compact ? "mx-auto w-full max-w-[18rem]" : undefined}>
        <PlanCard
          href="#"
          linkAs={Inert}
          headingLevel={3}
          title={title}
          startsAt={startsAt}
          area={input.area || input.city}
          city={input.area ? input.city : undefined}
          categoryLabel={input.categoryName}
          categorySlug={input.categorySlug ?? undefined}
          audience={input.audience ?? "family"}
          filled={input.spotsTaken}
          capacity={capacity}
          costPerPerson={cost}
          cover={input.cover.image}
          coverColor={input.cover.color}
          sizes="(min-width: 1024px) 420px, 100vw"
        />
      </div>
      {withOg ? (
        <figure className="flex flex-col gap-2">
          <figcaption className="text-meta text-muted">{t("og")}</figcaption>
          <div className="overflow-hidden rounded-tile border border-line bg-surface">
            <div className="flex aspect-[1.91/1] w-full">
              <CoverImage
                image={input.cover.image}
                color={input.cover.color}
                categorySlug={input.categorySlug}
                fallbackSize="sm"
                sizes="240px"
                className="h-full w-[55%] shrink-0"
              />
              <div className="flex min-w-0 flex-1 flex-col justify-between gap-1 bg-canvas p-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="line-clamp-2 text-meta font-bold break-words text-ink">{title}</p>
                  {input.startsAt ? (
                    <p className="truncate text-caption text-muted">
                      {format.dateTime(new Date(input.startsAt), {
                        weekday: "short",
                        day: "numeric",
                        month: "short",
                        timeZone: TIME_ZONE,
                      })}
                    </p>
                  ) : null}
                </div>
                <div className="flex items-end justify-between gap-2">
                  <SpotsMeter
                    filled={input.spotsTaken}
                    total={capacity}
                    labelMode="left"
                    tone="accent"
                    hideDots={capacity > 8}
                    className="min-w-0 text-caption"
                  />
                  <Mark size={18} />
                </div>
              </div>
            </div>
          </div>
        </figure>
      ) : null}
    </div>
  );
}
