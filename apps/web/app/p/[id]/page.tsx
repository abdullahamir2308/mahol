import type { PlanViewSource } from "@/lib/analytics";
import { getSessionUser } from "@/lib/auth";
import { enforceAccountGate } from "@/lib/auth-profile-enforce";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@mahol/core";
import { CURRENCY, TIME_ZONE } from "@mahol/i18n";
import { COVER_SIZES, planCover } from "@/lib/covers/image";
import {
  ActionCard,
  Avatar,
  AudienceBadge,
  Badge,
  buttonClassName,
  CategoryFallbackCover,
  CategoryIcon,
  CoverImage,
  DateTile,
  Facepile,
  FactRow,
  LockedCard,
  SpotsMeter,
  StatTiles,
  VerifiedBadge,
} from "@mahol/ui";
import {
  Gauge,
  MapPin,
  Navigation,
  ShieldCheck,
  Ticket,
  UserCheck,
  Users,
  Wallet,
} from "lucide-react";
import type { Metadata } from "next";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  FamilyShareEntry,
  HostSafetyMenu,
  ReportPlanButton,
} from "@/components/safety/entry-points";
import { ChatLink } from "./_components/chat-link";
import { DayOfPanel } from "@/app/(shell)/plans/_components/day-of-panel";
import { HeroActions } from "./_components/hero-actions";
import { JoinPanel, type JoinLabels } from "./_components/join-panel";
import { ShareActions } from "./_components/share-actions";
import { TrackPlanView } from "./_components/track-plan-view";
import { getAnonPublicPlan } from "./_lib/anon";
import { toCardAudience } from "./_lib/display";
import { deriveJoinView, signInHref } from "./_lib/join";
import { loadPlanPage, type PlanPageData } from "./_lib/load";
import { buildPlanMetadata } from "./_lib/meta";
import { planPath, siteOrigin } from "./_lib/origin";
import { withBdiName } from "./_lib/person-name";
import { whatsappHref } from "./_lib/share";
import { planViewSource } from "./_lib/source";
import { spotsLeft } from "./_lib/view";
import { getWhenFormatter } from "./_lib/when";

type Params = { params: Promise<{ id: string }> };
type PageProps = Params & { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const t = await getTranslations("plan.meta");
  const brand = (await getTranslations("brand"))("name");
  const unavailable: Metadata = {
    title: t("unavailableTitle"),
    robots: { index: false, follow: false },
  };
  if (!uuidSchema.safeParse(id).success) return unavailable;

  // Link previews are built from the logged-out view only, whoever is asking.
  const [plan, origin, when] = await Promise.all([
    getAnonPublicPlan(id),
    siteOrigin(),
    getWhenFormatter(),
  ]);
  const locale = await getLocale();
  return buildPlanMetadata({
    origin,
    planId: id,
    plan,
    text: {
      siteName: brand,
      genericTitle: t("genericTitle", { brand }),
      genericDescription: t("genericDescription"),
      unavailableTitle: t("unavailableTitle"),
      describe: (p) =>
        t("description", {
          category: locale === "ur" ? p.category_name_ur : p.category_name_en,
          when: when.when(new Date(p.starts_at), "short", true),
          place: [p.area_name, locale === "ur" ? p.city_name_ur : p.city_name_en]
            .filter(Boolean)
            .join(", "),
          spots: p.spots_left,
        }),
    },
  });
}

export default async function PlanPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  // Anything that isn't a plan id is "not available" (same page as a plan the viewer may not see).
  if (!uuidSchema.safeParse(id).success) notFound();
  // The layout checks too, but a layout is not re-run on a client navigation.
  await enforceAccountGate();

  const locale = await getLocale();
  const [supabase, user] = await Promise.all([createSupabaseServerClient(), getSessionUser()]);

  const data = await loadPlanPage(supabase, user?.id ?? null, id, locale);
  if (data.kind === "unavailable") notFound();
  if (data.kind === "restricted") return <RestrictedPlan planId={id} data={data} />;
  return <PlanDetails planId={id} data={data} source={planViewSource((await searchParams).src)} />;
}

async function RestrictedPlan({
  planId,
  data,
}: {
  planId: string;
  data: Extract<PlanPageData, { kind: "restricted" }>;
}) {
  const t = await getTranslations("plan.restricted");
  return (
    <div className="mx-auto flex w-full max-w-[35rem] flex-col gap-6 py-4 lg:py-8">
      {/* Restricted plans never get a photo: the brand fallback stands in (design.md 2.7.4). */}
      <div className="aspect-[4/3] overflow-hidden rounded-hero lg:aspect-video lg:rounded-card">
        <CategoryFallbackCover />
      </div>
      <LockedCard
        variant="page"
        headingLevel={1}
        title={
          data.signedIn
            ? t("finishProfile")
            : data.audience === "women_only"
              ? t("women")
              : t("men")
        }
        action={
          data.signedIn ? (
            <Link href="/onboarding" className={buttonClassName()}>
              {t("finish")}
            </Link>
          ) : (
            <Link href={signInHref(planId)} className={buttonClassName()}>
              {t("signIn")}
            </Link>
          )
        }
      />
    </div>
  );
}

function Section({
  title,
  children,
  id,
}: {
  title: string;
  children: React.ReactNode;
  id: string;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-heading">
        {title}
      </h2>
      {children}
    </section>
  );
}

async function PlanDetails({
  planId,
  data,
  source,
}: {
  planId: string;
  data: Extract<PlanPageData, { kind: "plan" }>;
  source: PlanViewSource;
}) {
  const { view, viewer, people, goingTotal, meeting } = data;
  const [t, ui, share, brand, format, whenFmt, origin] = await Promise.all([
    getTranslations("plan"),
    getTranslations("ui"),
    getTranslations("share"),
    getTranslations("brand"),
    getFormatter(),
    getWhenFormatter(),
    siteOrigin(),
  ]);

  const startsAt = new Date(view.startsAt);
  const endsAt = view.endsAt ? new Date(view.endsAt) : null;
  const left = spotsLeft(view);
  const url = `${origin}${planPath(planId)}`;
  const shareMessage = share("message", {
    title: view.title,
    when: whenFmt.when(startsAt),
    brand: brand("name"),
    url,
  });
  const shareLabels = {
    title: share("title"),
    whatsapp: share("whatsapp"),
    copy: share("copy"),
    copied: share("copied"),
    copyFailed: share("copyFailed"),
    copyFailedHint: share("copyFailedHint"),
    more: share("more"),
  };

  const joinView = deriveJoinView({
    signedIn: viewer.signedIn,
    isHost: viewer.isHost,
    membership: viewer.membership,
    planStatus: view.status,
    startsAt: view.startsAt,
    joinMode: view.joinMode,
    spotsLeft: left,
  });
  const inside = viewer.isHost || viewer.membership === "approved";
  const closed = view.status === "cancelled" || view.status === "completed";

  const joinLabels: JoinLabels = {
    signIn: t("join.signIn"),
    join: t("join.join"),
    request: t("join.request"),
    waitlist: t("join.waitlist"),
    sending: t("join.sending"),
    hosting: t("join.hosting"),
    state: {
      approved: {
        title: t("join.state.approved.title"),
        description: t("join.state.approved.description"),
      },
      requested: {
        title: t("join.state.requested.title"),
        description: t("join.state.requested.description"),
      },
      waitlisted: {
        title: t("join.state.waitlisted.title"),
        description: t("join.state.waitlisted.description"),
      },
      full: { title: t("join.state.full.title"), description: t("join.state.full.description") },
      declined: {
        title: t("join.state.declined.title"),
        description: t("join.state.declined.description"),
      },
    },
    closed: {
      cancelled: t("closed.cancelled"),
      completed: t("closed.completed"),
      started: t("closed.started"),
    },
  };

  const amount = format.number(view.costPerPersonPkr, {
    style: "currency",
    currency: CURRENCY,
    maximumFractionDigits: 0,
  });
  const free = view.costPerPersonPkr <= 0;
  const cost = free ? ui("planCard.free") : ui("planCard.perPerson", { amount });
  const day = format.dateTime(startsAt, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: TIME_ZONE,
  });
  const time = whenFmt.timeRange(startsAt, endsAt);
  const where = [view.areaName, view.cityName].filter(Boolean).join(" · ");
  const { cover, color } = planCover(
    {
      id: view.id,
      categorySlug: view.categorySlug,
      coverPath: view.cover.path,
      coverPreset: view.cover.preset,
      coverColor: view.cover.color,
    },
    COVER_SIZES.hero,
    { presized: true },
  );
  const filled = view.status === "full" ? view.capacity : view.spotsTaken;
  const stats = [
    {
      key: "spots",
      label: t("stats.spotsLeft"),
      value: format.number(left),
      icon: <Users className="size-4" />,
    },
    {
      key: "cost",
      label: t("stats.perPerson"),
      value: free ? ui("planCard.free") : amount,
      icon: <Wallet className="size-4" />,
    },
    ...(view.skillLevel
      ? [
          {
            key: "level",
            label: t("stats.level"),
            value: t(`skill.${view.skillLevel}`),
            icon: <Gauge className="size-4" />,
          },
        ]
      : []),
  ];
  const audienceKey = view.audience === "mixed" ? "family" : view.audience;

  return (
    <article className="flex flex-col gap-8 py-2 lg:grid lg:grid-cols-12 lg:gap-x-12 lg:gap-y-0 lg:py-8">
      <TrackPlanView
        planId={planId}
        category={view.categorySlug}
        audience={view.audience}
        source={source}
      />

      <div className="flex min-w-0 flex-col gap-8 lg:col-span-7 lg:gap-10">
        <header className="flex flex-col gap-4">
          <CoverImage
            image={cover}
            color={color}
            categorySlug={view.categorySlug}
            sizes={COVER_SIZES.hero}
            priority
            className="aspect-[4/3] rounded-hero lg:aspect-video lg:rounded-card"
          >
            <div className="absolute inset-x-3 top-3 flex items-start justify-between">
              <HeroActions
                fallbackHref={viewer.signedIn ? "/discover" : "/"}
                backLabel={t("back")}
                shareLabel={ui("share")}
                share={{
                  url,
                  title: view.title,
                  message: shareMessage,
                  whatsappHref: whatsappHref(shareMessage),
                  labels: shareLabels,
                }}
              />
            </div>
          </CoverImage>
          <div className="flex flex-wrap items-center gap-2">
            <AudienceBadge audience={toCardAudience(view.audience)} />
            {view.categoryName ? (
              <Badge
                tone="outline"
                icon={<CategoryIcon slug={view.categorySlug} className="size-4" />}
              >
                {view.categoryName}
              </Badge>
            ) : null}
          </div>
          <h1 className="text-title break-words text-balance text-ink lg:text-display">
            {view.title}
          </h1>
        </header>

        {viewer.signedIn ? (
          <DayOfPanel
            planId={planId}
            plan={{
              startsAt: view.startsAt,
              endsAt: view.endsAt,
              status: view.status,
              isHost: viewer.isHost,
              membership: viewer.membership,
            }}
          />
        ) : null}

        <ul className="flex flex-col gap-4">
          <li>
            <FactRow
              leading={<DateTile date={view.startsAt} size="lg" />}
              label={t("labels.when")}
              primary={day}
              secondary={<time dateTime={startsAt.toISOString()}>{time}</time>}
            />
          </li>
          {where ? (
            <li>
              <FactRow
                icon={<MapPin className="size-5" />}
                label={t("labels.where")}
                primary={where}
                secondary={inside ? undefined : t("facts.exactLater")}
              />
            </li>
          ) : null}
        </ul>

        <div className="flex flex-col gap-4">
          <StatTiles items={stats} />
          <SpotsMeter filled={filled} total={view.capacity} size="lg" />
        </div>

        {view.host.name ? (
          <section
            aria-label={t("labels.host")}
            className="flex items-center gap-4 rounded-card border border-line bg-surface p-4"
          >
            <Avatar person={{ name: view.host.name }} size="md" />
            <div className="flex min-w-0 flex-1 flex-col">
              <p className="truncate text-body font-semibold text-ink">
                {withBdiName((name) => ui("planCard.hostedBy", { name }), view.host.name)}
              </p>
              <p className="text-meta text-muted">{t("hostRole")}</p>
            </div>
            {view.host.verified ? <VerifiedBadge /> : null}
            {viewer.signedIn && !viewer.isHost && view.host.id ? (
              <HostSafetyMenu hostId={view.host.id} hostName={view.host.name} />
            ) : null}
          </section>
        ) : null}

        {viewer.signedIn ? (
          <Section id="plan-going" title={t("labels.going")}>
            {inside ? (
              goingTotal > 0 ? (
                <Facepile people={people} total={goingTotal} />
              ) : (
                <p className="text-body text-muted">{t("going.none")}</p>
              )
            ) : (
              <p className="text-body text-muted">{t("going.hidden")}</p>
            )}
          </Section>
        ) : null}

        {inside ? <ChatLink planId={planId} /> : null}

        {view.description ? (
          <Section id="plan-about" title={t("labels.about")}>
            <p className="text-body break-words whitespace-pre-line text-ink">{view.description}</p>
          </Section>
        ) : null}

        <Section id="plan-know" title={t("know.title")}>
          <ul className="flex flex-col gap-4">
            <li>
              <FactRow
                icon={<ShieldCheck className="size-5" />}
                primary={t("know.who")}
                secondary={t(`know.audience.${audienceKey}`)}
              />
            </li>
            <li>
              <FactRow
                icon={<Wallet className="size-5" />}
                primary={t("know.cost")}
                secondary={
                  <>
                    {free ? t("know.costFree") : t("know.costSplit", { amount })}
                    {view.costNote ? <span className="block">{view.costNote}</span> : null}
                  </>
                }
              />
            </li>
            {view.joinMode ? (
              <li>
                <FactRow
                  icon={
                    view.joinMode === "open" ? (
                      <Ticket className="size-5" />
                    ) : (
                      <UserCheck className="size-5" />
                    )
                  }
                  primary={t("know.joining")}
                  secondary={t(`know.joinMode.${view.joinMode}`)}
                />
              </li>
            ) : null}
            {view.skillLevel ? (
              <li>
                <FactRow
                  icon={<Gauge className="size-5" />}
                  primary={t("labels.skill")}
                  secondary={t(`skill.${view.skillLevel}`)}
                />
              </li>
            ) : null}
          </ul>
        </Section>

        {!closed ? (
          <Section id="plan-meeting" title={t("meeting.title")}>
            {meeting ? (
              <div className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4">
                {meeting.text ? (
                  <p className="flex items-start gap-3 text-body break-words whitespace-pre-line text-ink">
                    <MapPin aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
                    {meeting.text}
                  </p>
                ) : null}
                {meeting.mapsUrl ? (
                  <a
                    href={meeting.mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonClassName({ variant: "secondary", className: "self-start" })}
                  >
                    <Navigation aria-hidden="true" className="size-5" />
                    {t("meeting.openMaps")}
                  </a>
                ) : null}
              </div>
            ) : (
              <LockedCard title={t("meeting.locked")} />
            )}
          </Section>
        ) : null}

        {viewer.signedIn && !viewer.isHost ? <ReportPlanButton planId={planId} /> : null}
      </div>

      {/* One element for the CTA on every screen size: the bottom bar on phones, the sticky card
          on desktop. The share row follows it (in the page flow on phones). */}
      <aside className="flex flex-col gap-4 lg:col-span-5 lg:sticky lg:top-24 lg:self-start">
        <ActionCard
          mobileBar
          label={t("join.label")}
          header={
            <>
              <p className="text-body font-semibold text-ink num lg:text-heading">{cost}</p>
              <p className="text-meta text-muted max-lg:hidden">{whenFmt.when(startsAt)}</p>
              <SpotsMeter
                filled={filled}
                total={view.capacity}
                labelMode="left"
                tone="accent"
                className="max-lg:[&>span:first-child]:hidden"
              />
            </>
          }
        >
          <JoinPanel
            planId={planId}
            view={joinView}
            labels={joinLabels}
            signInHref={signInHref(planId)}
          />
        </ActionCard>
        <section aria-label={share("title")} className="flex flex-col gap-1 lg:px-2">
          <h2 className="sr-only">{share("title")}</h2>
          <ShareActions
            compact
            url={url}
            title={view.title}
            message={shareMessage}
            whatsappHref={whatsappHref(shareMessage)}
            labels={shareLabels}
          />
        </section>
        {inside && !closed ? <FamilyShareEntry planId={planId} /> : null}
      </aside>
    </article>
  );
}
