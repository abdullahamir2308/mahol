import { CURRENCY } from "@mahol/i18n";
import { Ban, CalendarDays, MapPin } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { ElementType } from "react";
import { cn } from "../lib/cn";
import { useWhen } from "../lib/use-when";
import { AvatarStack, type AvatarPerson } from "./avatar-stack";
import { AudienceBadge, Badge, type Audience } from "./badge";
import { Skeleton, SkeletonGroup } from "./skeleton";
import { SpotsMeter } from "./spots-meter";

export type PlanStatus = "open" | "full" | "cancelled" | "past";

export interface PlanCardProps {
  /** Activity title. Cards lead with the activity (design principle 1). */
  title: string;
  /** Start time: ISO string or Date (UTC instant). Shown in Asia/Karachi. */
  startsAt: string | Date;
  /** Neighbourhood or venue area. The exact meeting point is members-only and never goes in a card. */
  area: string;
  city?: string;
  /** Category name, already localised (from the categories table). */
  categoryLabel?: string;
  audience: Audience;
  /** Approved members including the host. */
  filled: number;
  capacity: number;
  /** Whole PKR per person. 0 shows "Free". */
  costPerPerson: number;
  hostFirstName?: string;
  /** Who is going (first names, optional photos). */
  going?: readonly AvatarPerson[];
  /** Activity photo (not people). Lazy-loaded. */
  imageUrl?: string;
  imageAlt?: string;
  status?: PlanStatus;
  /** Destination of the whole card. */
  href: string;
  /** Link component, e.g. next/link. Defaults to <a>. */
  linkAs?: ElementType;
  /** Heading level of the title. Default 3 (under a page-level h1/h2). */
  headingLevel?: 2 | 3 | 4;
  className?: string;
}

/**
 * Plan card. Server-safe (no client JS). The whole card is one link (stretched on the title),
 * so there is a single tab stop and a clear accessible name.
 */
export function PlanCard({
  title,
  startsAt,
  area,
  city,
  categoryLabel,
  audience,
  filled,
  capacity,
  costPerPerson,
  hostFirstName,
  going,
  imageUrl,
  imageAlt,
  status = "open",
  href,
  linkAs,
  headingLevel = 3,
  className,
}: PlanCardProps) {
  const t = useTranslations("ui.planCard");
  const format = useFormatter();
  const formatWhen = useWhen();
  const Heading = `h${headingLevel}` as const;
  const LinkTag: ElementType = linkAs ?? "a";

  const date = typeof startsAt === "string" ? new Date(startsAt) : startsAt;
  const validDate = !Number.isNaN(date.getTime());
  const when = validDate ? formatWhen(date) : "";
  const cost =
    costPerPerson <= 0
      ? t("free")
      : t("perPerson", {
          amount: format.number(costPerPerson, {
            style: "currency",
            currency: CURRENCY,
            maximumFractionDigits: 0,
          }),
        });
  const inactive = status === "cancelled" || status === "past";
  // A plan marked "full" always reads as full, whatever the counts say.
  const shownFilled = status === "full" ? capacity : filled;

  return (
    <article
      data-status={status}
      className={cn(
        "relative flex flex-col overflow-hidden rounded-card border border-line has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent",
        // Cancelled and finished plans sit flat on the canvas instead of a white card. No opacity:
        // fading text would drop it below AA contrast (caught by the browser axe run).
        inactive ? "bg-canvas" : "bg-surface",
        className,
      )}
    >
      {imageUrl ? (
        <img
          src={imageUrl}
          alt={imageAlt ?? ""}
          loading="lazy"
          decoding="async"
          className="aspect-[16/9] w-full bg-sand object-cover"
        />
      ) : null}

      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          {audience !== "open" ? <AudienceBadge audience={audience} /> : null}
          {categoryLabel ? <Badge tone="outline">{categoryLabel}</Badge> : null}
          {status === "cancelled" ? (
            <Badge tone="accent" icon={<Ban className="size-4" />}>
              {t("status.cancelled")}
            </Badge>
          ) : null}
          {status === "past" ? <Badge tone="neutral">{t("status.past")}</Badge> : null}
        </div>

        <Heading className="line-clamp-2 text-lg font-bold text-ink">
          <LinkTag
            href={href}
            className="rounded-sm outline-none after:absolute after:inset-0 after:content-['']"
          >
            {title}
          </LinkTag>
        </Heading>

        <ul className="flex flex-col gap-1.5 text-base text-ink">
          <li className="flex items-start gap-2">
            <CalendarDays aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted" />
            <span className="sr-only">{t("when")}: </span>
            {validDate ? <time dateTime={date.toISOString()}>{when}</time> : null}
          </li>
          <li className="flex items-start gap-2">
            <MapPin aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted" />
            <span className="sr-only">{t("where")}: </span>
            <span className="min-w-0 break-words">{city ? `${area} · ${city}` : area}</span>
          </li>
        </ul>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-3">
          <SpotsMeter filled={shownFilled} total={capacity} labelMode="left" />
          <span className="ms-auto text-base font-bold text-ink">{cost}</span>
        </div>

        {hostFirstName || (going && going.length > 0) ? (
          <div className="flex items-center justify-between gap-3">
            {hostFirstName ? (
              <span className="min-w-0 truncate text-sm text-muted">
                {t("hostedBy", { name: hostFirstName })}
              </span>
            ) : (
              <span />
            )}
            {going && going.length > 0 ? (
              <AvatarStack people={going} size="sm" total={filled} />
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}

/** Loading placeholder with the same footprint as PlanCard (announced once as "Loading"). */
export function PlanCardSkeleton({
  withImage = false,
  className,
}: {
  withImage?: boolean;
  className?: string;
}) {
  return (
    <SkeletonGroup
      className={cn("overflow-hidden rounded-card border border-line bg-surface", className)}
    >
      {withImage ? <Skeleton className="aspect-[16/9] w-full rounded-none" /> : null}
      <div className="flex flex-col gap-3 p-4">
        <Skeleton className="h-6 w-24 rounded-pill" />
        <Skeleton className="h-6 w-4/5" />
        <Skeleton className="h-5 w-3/5" />
        <Skeleton className="h-5 w-2/5" />
        <div className="flex items-center justify-between border-t border-line pt-3">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-5 w-20" />
        </div>
      </div>
    </SkeletonGroup>
  );
}
