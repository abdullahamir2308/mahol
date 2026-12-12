import type { PlanViewSource } from "@/lib/analytics";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@mahol/core";
import { CURRENCY } from "@mahol/i18n";
import {
  Avatar,
  AudienceBadge,
  AvatarStack,
  Badge,
  buttonClassName,
  EmptyState,
  SpotsMeter,
  VerifiedBadge,
} from "@mahol/ui";
import { CalendarDays, Gauge, Lock, MapPin, Navigation, Wallet } from "lucide-react";
import type { Metadata } from "next";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { JoinPanel, type JoinLabels } from "./_components/join-panel";
import { ShareActions } from "./_components/share-actions";
import { TrackPlanView } from "./_components/track-plan-view";
import { getAnonPublicPlan } from "./_lib/anon";
import { toCardAudience } from "./_lib/display";
import { deriveJoinView, signInHref } from "./_lib/join";
import { loadPlanPage, type PlanPageData } from "./_lib/load";
import { buildPlanMetadata } from "./_lib/meta";
import { planPath, siteOrigin } from "./_lib/origin";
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

  const locale = await getLocale();
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  // TODO(W1.4): read the session through getSessionUser() from "@/lib/auth" once it is on main.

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
    <EmptyState
      headingLevel={1}
      title={
        data.signedIn ? t("finishProfile") : data.audience === "women_only" ? t("women") : t("men")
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
  );
}

function Detail({
  icon,
  label,
  children,
}: {
  icon: ReactNode;
  label: string;
  children: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 text-base text-ink">
      <span aria-hidden="true" className="mt-0.5 shrink-0 text-muted">
        {icon}
      </span>
      <span className="sr-only">{label}: </span>
      <span className="min-w-0 break-words">{children}</span>
    </li>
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
    getTranslations("ui.planCard"),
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

  const cost =
    view.costPerPersonPkr <= 0
      ? ui("free")
      : ui("perPerson", {
          amount: format.number(view.costPerPersonPkr, {
            style: "currency",
            currency: CURRENCY,
            maximumFractionDigits: 0,
          }),
        });
  const where = [view.areaName, view.cityName].filter(Boolean).join(" · ");

  return (
    <article className="flex flex-col gap-6 py-4">
      <TrackPlanView
        planId={planId}
        category={view.categorySlug}
        audience={view.audience}
        source={source}
      />
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <AudienceBadge audience={toCardAudience(view.audience)} />
          {view.categoryName ? <Badge tone="outline">{view.categoryName}</Badge> : null}
        </div>
        <h1 className="text-3xl font-bold break-words text-ink">{view.title}</h1>
      </header>

      <ul className="flex flex-col gap-3">
        <Detail icon={<CalendarDays className="size-5" />} label={t("labels.when")}>
          <time dateTime={startsAt.toISOString()}>{whenFmt.range(startsAt, endsAt)}</time>
        </Detail>
        {where ? (
          <Detail icon={<MapPin className="size-5" />} label={t("labels.where")}>
            {where}
          </Detail>
        ) : null}
        <Detail icon={<Wallet className="size-5" />} label={t("labels.cost")}>
          {cost}
          {view.costNote ? <span className="block text-sm text-muted">{view.costNote}</span> : null}
        </Detail>
        {view.skillLevel && view.skillLevel !== "any" ? (
          <Detail icon={<Gauge className="size-5" />} label={t("labels.skill")}>
            {t(`skill.${view.skillLevel}`)}
          </Detail>
        ) : null}
      </ul>

      <SpotsMeter
        filled={view.status === "full" ? view.capacity : view.spotsTaken}
        total={view.capacity}
      />

      <section aria-label={t("join.label")}>
        <JoinPanel
          planId={planId}
          view={joinView}
          labels={joinLabels}
          signInHref={signInHref(planId)}
        />
      </section>

      {view.host.name ? (
        <section aria-label={t("labels.host")} className="flex items-center gap-3">
          <Avatar person={{ name: view.host.name }} />
          <p className="min-w-0 flex-1 truncate text-base text-ink">
            {ui("hostedBy", { name: view.host.name })}
          </p>
          {view.host.verified ? <VerifiedBadge /> : null}
        </section>
      ) : null}

      {view.description ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-bold">{t("labels.about")}</h2>
          <p className="text-base break-words whitespace-pre-line text-ink">{view.description}</p>
        </section>
      ) : null}

      {viewer.signedIn ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-bold">{t("labels.going")}</h2>
          {inside ? (
            goingTotal > 0 ? (
              <AvatarStack people={people} total={goingTotal} />
            ) : (
              <p className="text-base text-muted">{t("going.none")}</p>
            )
          ) : (
            <p className="text-base text-muted">{t("going.hidden")}</p>
          )}
        </section>
      ) : null}

      {!closed ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-bold">{t("meeting.title")}</h2>
          {meeting ? (
            <>
              {meeting.text ? (
                <p className="text-base break-words whitespace-pre-line text-ink">{meeting.text}</p>
              ) : null}
              {meeting.mapsUrl ? (
                <a
                  href={meeting.mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonClassName({ variant: "secondary" })}
                >
                  <Navigation aria-hidden="true" className="size-5" />
                  {t("meeting.openMaps")}
                </a>
              ) : null}
            </>
          ) : (
            <p className="flex items-start gap-2 text-base text-muted">
              <Lock aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
              {t("meeting.locked")}
            </p>
          )}
        </section>
      ) : null}

      <section
        aria-label={share("title")}
        className="flex flex-col gap-3 border-t border-line pt-6"
      >
        <h2 className="text-lg font-bold">{share("title")}</h2>
        <ShareActions
          url={url}
          title={view.title}
          message={shareMessage}
          whatsappHref={whatsappHref(shareMessage)}
          labels={{
            whatsapp: share("whatsapp"),
            copy: share("copy"),
            copied: share("copied"),
            copyFailed: share("copyFailed"),
            copyFailedHint: share("copyFailedHint"),
            more: share("more"),
          }}
        />
      </section>
    </article>
  );
}
