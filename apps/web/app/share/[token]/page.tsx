import { createAnonClient } from "@/app/p/[id]/_lib/anon";
import { isFamilyToken } from "@mahol/core";
import { resolveFamilyLink, type FamilyLinkView } from "@mahol/db";
import { TIME_ZONE } from "@mahol/i18n";
import {
  AudienceBadge,
  buttonClassName,
  CategoryFallbackCover,
  DateTile,
  FactRow,
  LockedCard,
  Mark,
} from "@mahol/ui";
import { Clock3, Link2Off, MapPin, Navigation, User, Users } from "lucide-react";
import type { Metadata } from "next";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { cache, type ReactNode } from "react";
import { toCardAudience } from "@/app/p/[id]/_lib/display";
import { withBdiName } from "@/app/p/[id]/_lib/person-name";
import { getWhenFormatter } from "@/app/p/[id]/_lib/when";

// Per token, never cached: a revoked or expired link must stop working at once.
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

/** One lookup per request (metadata and page share it). Anonymous client: no session involved. */
const resolve = cache(async (token: string): Promise<FamilyLinkView | null> => {
  if (!isFamilyToken(token)) return null;
  try {
    return await resolveFamilyLink(createAnonClient(), token);
  } catch {
    return null;
  }
});

/**
 * Nothing about the plan goes into metadata: link previews (WhatsApp, iMessage) show only a generic
 * title, so a forwarded preview never leaks the place or time. No index, no referrer.
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("share.family.page");
  return {
    title: t("metaTitle"),
    description: null,
    robots: {
      index: false,
      follow: false,
      nocache: true,
      googleBot: { index: false, follow: false },
    },
    referrer: "no-referrer",
    openGraph: null,
    twitter: null,
  };
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh w-full flex-col">
      <header className="mx-auto flex w-full max-w-[35rem] items-center px-4 py-2 lg:max-w-[45rem]">
        <span className="flex size-11 items-center justify-center" aria-hidden="true">
          <Mark size={28} />
        </span>
      </header>
      <main id="main" className="mx-auto w-full max-w-[35rem] flex-1 px-4 pb-12 lg:max-w-[45rem]">
        {children}
      </main>
    </div>
  );
}

/**
 * S15 Family share page (W2.5): public, tokenised, no sign-in. Safe fields only, from
 * resolve_family_link (DECISIONS 2026-12-19): title, audience, times, area, meeting point, host first
 * name + initial (unless hidden from men), first names of members, and the expiry. Expired, revoked
 * or otherwise invalid links get one calm "isn't available" state with no detail.
 */
export default async function FamilySharePage({ params }: Params) {
  const { token } = await params;
  const [link, t, brand] = await Promise.all([
    resolve(token),
    getTranslations("share.family.page"),
    getTranslations("brand"),
  ]);

  if (!link) {
    return (
      <Frame>
        <div className="flex flex-col gap-6 py-6" data-testid="family-unavailable">
          <div className="aspect-[4/3] overflow-hidden rounded-hero">
            <CategoryFallbackCover />
          </div>
          <LockedCard
            variant="page"
            headingLevel={1}
            icon={<Link2Off className="size-6" />}
            title={t("unavailableTitle")}
            description={t("unavailableBody")}
          />
        </div>
      </Frame>
    );
  }

  const [format, when, locale] = await Promise.all([
    getFormatter(),
    getWhenFormatter(),
    getLocale(),
  ]);
  const startsAt = new Date(link.starts_at);
  const endsAt = link.ends_at ? new Date(link.ends_at) : null;
  const city = locale === "ur" ? link.city_name_ur : link.city_name_en;
  const where = [link.area_name, city].filter(Boolean).join(" · ");
  const hostName = link.host_first_name
    ? [link.host_first_name, link.host_last_initial ? `${link.host_last_initial}.` : null]
        .filter(Boolean)
        .join(" ")
    : null;
  const names = link.member_first_names ?? [];
  const expires = format.dateTime(new Date(link.expires_at), {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  });
  const day = format.dateTime(startsAt, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: TIME_ZONE,
  });

  return (
    <Frame>
      <article className="flex flex-col gap-6 py-4" data-testid="family-plan">
        <header className="flex flex-col gap-3">
          <p className="text-caption font-semibold tracking-wide text-accent-text uppercase">
            {t("eyebrow")}
          </p>
          <div className="flex flex-wrap gap-2">
            <AudienceBadge audience={toCardAudience(link.audience)} />
          </div>
          <h1 className="text-title break-words text-balance">{link.plan_title}</h1>
          {link.plan_status === "full" ? <p className="text-meta text-muted">{t("full")}</p> : null}
          {link.plan_status === "completed" ? (
            <p className="text-meta text-muted">{t("completed")}</p>
          ) : null}
        </header>

        <ul className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4">
          <li>
            <FactRow
              leading={<DateTile date={link.starts_at} size="lg" />}
              label={t("when")}
              primary={day}
              secondary={
                <time dateTime={startsAt.toISOString()}>{when.timeRange(startsAt, endsAt)}</time>
              }
            />
          </li>
          {where ? (
            <li>
              <FactRow icon={<MapPin className="size-5" />} label={t("where")} primary={where} />
            </li>
          ) : null}
          {link.venue ? (
            <li>
              <FactRow
                icon={<Navigation className="size-5" />}
                label={t("venue")}
                primary={<span className="break-words whitespace-pre-line">{link.venue}</span>}
              />
            </li>
          ) : null}
          <li>
            <FactRow
              icon={<User className="size-5" />}
              label={t("host")}
              primary={
                hostName
                  ? withBdiName((name) => t("hostedBy", { name }), hostName)
                  : t("hostHidden")
              }
            />
          </li>
          <li>
            <FactRow
              icon={<Users className="size-5" />}
              primary={t("going", { count: names.length })}
              secondary={names.length > 0 ? names.join(locale === "ur" ? "، " : ", ") : undefined}
            />
          </li>
        </ul>

        <p
          className="flex items-start gap-2 rounded-tile bg-sand p-3 text-meta text-ink"
          data-testid="family-expiry"
        >
          <Clock3 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {t("expires", { date: expires })}
        </p>

        <section
          aria-labelledby="about-brand"
          className="flex flex-col gap-2 border-t border-line pt-6"
        >
          <h2 id="about-brand" className="text-heading">
            {t("aboutTitle", { brand: brand("name") })}
          </h2>
          <p className="text-body text-muted">{t("aboutBody", { brand: brand("name") })}</p>
          <Link
            href="/"
            rel="noreferrer"
            className={buttonClassName({ variant: "secondary", className: "self-start" })}
          >
            {t("cta", { brand: brand("name") })}
          </Link>
        </section>
      </article>
    </Frame>
  );
}
