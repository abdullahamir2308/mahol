import { CURRENCY, TIME_ZONE } from "@mahol/i18n";
import { Ban, Mars, Users, UsersRound, Venus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { ElementType, ReactNode } from "react";
import { cn } from "../lib/cn";
import { isolateLtr } from "../lib/use-when";
import { AvatarStack, type AvatarPerson } from "./avatar-stack";
import type { Audience } from "./badge";
import { CoverImage, type CoverSource } from "./cover-image";
import { DateTile } from "./facts";
import { Skeleton, SkeletonGroup } from "./skeleton";
import { SpotsMeter } from "./spots-meter";

/** Feature cards draw the dots meter up to this capacity (design.md 2.7.4: the meter must not push the price off the row). */
const CARD_MAX_DOTS = 6;

export type PlanStatus = "open" | "full" | "cancelled" | "past";

export interface PlanCardStatusPill {
  label: string;
  /** "ink" for the viewer's strongest state (Hosting, Going), "accent" for attention, "neutral" otherwise. */
  tone?: "ink" | "accent" | "neutral";
  icon?: ReactNode;
}

export interface PlanCardProps {
  /** Activity title. Cards lead with the activity (design principle 1). */
  title: string;
  /** Start time: ISO string or Date (UTC instant). Shown in Asia/Karachi. */
  startsAt: string | Date;
  /** Neighbourhood or venue area. The exact meeting point is members-only and never goes in a card. */
  area: string;
  city?: string;
  /** Category name, already localised (from the categories table). Used for the fallback cover's label. */
  categoryLabel?: string;
  /** Category slug: the fallback cover's tint and icon. */
  categorySlug?: string | null;
  audience: Audience;
  /** Taken spots. */
  filled: number;
  capacity: number;
  /** Whole PKR per person. 0 shows "Free". */
  costPerPerson: number;
  /** Who is going (first names, optional photos), when the viewer may know. */
  going?: readonly AvatarPerson[];
  /** Everyone going (defaults to `filled`). */
  goingTotal?: number;
  /** Resolved cover photo; null/undefined shows the brand fallback. */
  cover?: CoverSource | null;
  /** Placeholder colour while the photo loads. */
  coverColor?: string | null;
  /** `sizes` for the photo's srcSet. Defaults suit a 1/2/3-column grid. */
  sizes?: string;
  /** Eager-load the photo (first cards above the fold). */
  priority?: boolean;
  status?: PlanStatus;
  /** "feature": 4:3 photo card for grids and carousels. "row": 1:1 thumbnail for lists (My plans, requests). */
  variant?: "feature" | "row";
  /** Row variant: the viewer's relation to the plan (Hosting / Requested / Going / Waitlisted / Past). */
  statusPill?: PlanCardStatusPill;
  /** Extra controls under the row (links, buttons); they sit above the card's stretched link. */
  actions?: ReactNode;
  /** Destination of the whole card. */
  href: string;
  /** Link component, e.g. next/link. Defaults to <a>. */
  linkAs?: ElementType;
  /** Heading level of the title. Default 3 (under a page-level h1/h2). */
  headingLevel?: 2 | 3 | 4;
  className?: string;
}

const audienceIcons: Record<Exclude<Audience, "open">, ReactNode> = {
  women_only: <Venus className="size-4" />,
  men_only: <Mars className="size-4" />,
  family: <Users className="size-4" />,
};

/** Audience pill on the photo (top-start): cream surface, ink text and an icon, never colour alone. */
function AudiencePill({ audience }: { audience: Audience }) {
  const t = useTranslations("ui.audience");
  if (audience === "open") return null;
  return (
    <span
      data-audience={audience}
      className="inline-flex max-w-full items-center gap-1 rounded-pill bg-canvas px-2.5 py-1 text-caption text-ink"
    >
      <span aria-hidden="true" className="inline-flex shrink-0">
        {audienceIcons[audience] ?? <UsersRound className="size-4" />}
      </span>
      <span className="truncate">{t(audience)}</span>
    </span>
  );
}

const pillTones = {
  ink: "bg-ink text-canvas",
  accent: "bg-accent-tint text-accent-text",
  neutral: "bg-sand text-ink",
} as const;

function StatusPill({ pill }: { pill: PlanCardStatusPill }) {
  return (
    <span
      data-status-pill=""
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-pill px-2.5 py-0.5 text-caption",
        pillTones[pill.tone ?? "neutral"],
      )}
    >
      {pill.icon ? (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {pill.icon}
        </span>
      ) : null}
      <span className="truncate">{pill.label}</span>
    </span>
  );
}

/**
 * Plan card v2 (design.md 2.7.5). Reading order everywhere: photo, title, when, where, who's going, cost. Server-safe
 * apart from the cover photo island. The whole card is one link (stretched on the title): a single tab stop with a
 * clear accessible name; `actions` sit above it.
 */
export function PlanCard({
  title,
  startsAt,
  area,
  city,
  categoryLabel,
  categorySlug,
  audience,
  filled,
  capacity,
  costPerPerson,
  going,
  goingTotal,
  cover,
  coverColor,
  sizes,
  priority = false,
  status = "open",
  variant = "feature",
  statusPill,
  actions,
  href,
  linkAs,
  headingLevel = 3,
  className,
}: PlanCardProps) {
  const t = useTranslations("ui.planCard");
  const tCover = useTranslations("ui.cover");
  const tUi = useTranslations("ui");
  const format = useFormatter();
  const Heading = `h${headingLevel}` as const;
  const LinkTag: ElementType = linkAs ?? "a";

  const date = typeof startsAt === "string" ? new Date(startsAt) : startsAt;
  const validDate = !Number.isNaN(date.getTime());
  const time = validDate
    ? isolateLtr(format.dateTime(date, { hour: "numeric", minute: "2-digit", timeZone: TIME_ZONE }))
    : "";
  const day = validDate
    ? format.dateTime(date, {
        weekday: "short",
        ...(variant === "row" ? { day: "numeric", month: "short" } : {}),
        timeZone: TIME_ZONE,
      })
    : "";
  const place = city ? `${area} · ${city}` : area;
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
  const goingCount = Math.max(goingTotal ?? filled, going?.length ?? 0);
  const fallbackLabel = categoryLabel ? tCover("fallback", { category: categoryLabel }) : undefined;

  const titleLink = (
    <Heading
      className={cn(
        "line-clamp-2 break-words text-card-title text-ink",
        variant === "row" && "text-body font-semibold",
      )}
    >
      <LinkTag
        href={href}
        className="rounded-sm outline-none after:absolute after:inset-0 after:z-0 after:content-['']"
      >
        {title}
      </LinkTag>
    </Heading>
  );

  const when = validDate ? (
    <time dateTime={date.toISOString()} className="num">
      {tUi("dateAndTime", { date: day, time })}
    </time>
  ) : null;

  const statusBadge =
    status === "cancelled" ? (
      <StatusPill
        pill={{ label: t("status.cancelled"), tone: "accent", icon: <Ban className="size-3.5" /> }}
      />
    ) : status === "past" && !statusPill ? (
      <StatusPill pill={{ label: t("status.past"), tone: "neutral" }} />
    ) : null;

  if (variant === "row") {
    return (
      <article
        data-status={status}
        data-variant="row"
        className={cn(
          "press relative flex flex-col gap-3 rounded-card border border-line p-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent",
          inactive ? "bg-canvas" : "bg-surface",
          className,
        )}
      >
        <div className="flex items-start gap-3">
          <CoverImage
            image={cover ?? null}
            color={coverColor}
            categorySlug={categorySlug}
            sizes="64px"
            fallbackSize="sm"
            className="size-16 shrink-0 rounded-thumb"
          />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            {titleLink}
            <p className="text-meta break-words text-muted">
              <span className="sr-only">{t("when")}: </span>
              {when}
              <span aria-hidden="true"> · </span>
              <span className="sr-only">{t("where")}: </span>
              {place}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5">
              {statusPill ? <StatusPill pill={statusPill} /> : null}
              {statusBadge}
              {!inactive ? (
                <SpotsMeter
                  filled={shownFilled}
                  total={capacity}
                  labelMode="left"
                  tone="accent"
                  hideDots
                />
              ) : null}
            </div>
          </div>
          {validDate ? <DateTile date={date} size="md" /> : null}
        </div>
        {actions ? <div className="relative z-10 flex flex-wrap gap-2">{actions}</div> : null}
      </article>
    );
  }

  return (
    <article
      data-status={status}
      data-variant="feature"
      className={cn(
        "press group relative flex flex-col gap-3 rounded-card has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-accent",
        className,
      )}
    >
      <CoverImage
        image={cover ?? null}
        color={coverColor}
        categorySlug={categorySlug}
        alt=""
        sizes={sizes ?? "(min-width: 1024px) 384px, (min-width: 640px) 50vw, 100vw"}
        priority={priority}
        className={cn("aspect-[4/3] w-full rounded-card", inactive && "grayscale-[60%]")}
      >
        {fallbackLabel && !cover ? <span className="sr-only">{fallbackLabel}</span> : null}
        <div className="pointer-events-none absolute inset-x-3 top-3 flex items-start justify-between gap-2">
          <AudiencePill audience={audience} />
          {validDate ? <DateTile date={date} size="sm" className="ms-auto shadow-float" /> : null}
        </div>
      </CoverImage>

      <div className="flex flex-col gap-1.5 px-1">
        {statusBadge ? <div className="flex">{statusBadge}</div> : null}
        {titleLink}
        <p className="text-meta break-words text-muted">
          <span className="sr-only">{t("when")}: </span>
          {when}
          <span aria-hidden="true"> · </span>
          <span className="sr-only">{t("where")}: </span>
          {place}
        </p>
        {!inactive ? (
          <div className="flex items-center gap-2 pt-1">
            {going && going.length > 0 ? (
              <AvatarStack people={going} total={goingCount} max={3} size="sm" />
            ) : null}
            <span className="text-meta text-ink num">{t("going", { count: goingCount })}</span>
          </div>
        ) : null}
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line pt-3">
          {/* Dots up to six places; bigger plans show the count only, so the price stays on the row. */}
          <SpotsMeter
            filled={shownFilled}
            total={capacity}
            labelMode="left"
            tone="accent"
            hideDots={capacity > CARD_MAX_DOTS}
          />
          <span className="ms-auto text-meta font-semibold text-ink num">{cost}</span>
        </div>
        {actions ? <div className="relative z-10 flex flex-wrap gap-2 pt-1">{actions}</div> : null}
      </div>
    </article>
  );
}

/** Loading placeholder with the same footprint as PlanCard (announced once as "Loading"). */
export function PlanCardSkeleton({
  variant = "feature",
  className,
}: {
  variant?: "feature" | "row";
  /** Kept for compatibility: v2 cards always have a photo block. */
  withImage?: boolean;
  className?: string;
}) {
  if (variant === "row") {
    return (
      <SkeletonGroup
        className={cn(
          "flex items-start gap-3 rounded-card border border-line bg-surface p-3",
          className,
        )}
      >
        <Skeleton className="size-16 shrink-0 rounded-thumb" />
        <div className="flex flex-1 flex-col gap-2 pt-1">
          <Skeleton className="h-5 w-4/5" />
          <Skeleton className="h-4 w-3/5" />
          <Skeleton className="h-5 w-24 rounded-pill" />
        </div>
        <Skeleton className="h-12 w-12 rounded-input" />
      </SkeletonGroup>
    );
  }
  return (
    <SkeletonGroup className={cn("flex flex-col gap-3", className)}>
      <Skeleton className="aspect-[4/3] w-full rounded-card" />
      <div className="flex flex-col gap-2 px-1">
        <Skeleton className="h-5 w-4/5" />
        <Skeleton className="h-4 w-3/5" />
        <Skeleton className="h-7 w-28 rounded-pill" />
        <div className="mt-1 flex items-center justify-between border-t border-line pt-3">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-4 w-20" />
        </div>
      </div>
    </SkeletonGroup>
  );
}
