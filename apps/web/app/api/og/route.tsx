import { getAnonPublicPlan } from "@/app/p/[id]/_lib/anon";
import { logger, withRequestContext } from "@/lib/log";
import { uuidSchema } from "@mahol/core";
import type { PublicPlan } from "@mahol/db";
import { loadMessages } from "@mahol/i18n/messages";
import { TIME_ZONE } from "@mahol/i18n";
import { createTranslator } from "next-intl";
import { ImageResponse } from "next/og";
import { OG_SIZE, OgCardView } from "./_components/og-card";
import { buildOgCard, type OgText } from "./_lib/card";
import { loadOgCover, ogCoverSource } from "./_lib/cover";
import { ogAssetOrigin } from "./_lib/asset-origin";
import { color } from "@mahol/ui/tokens";
import { categoryTintKey } from "@mahol/ui";

// Reads the request URL and the database, so never prerendered. The CDN cache below does the caching.
export const dynamic = "force-dynamic";

const CACHE_OK = "public, max-age=300, s-maxage=300, stale-while-revalidate=3600";
const CACHE_FALLBACK = "public, max-age=60, s-maxage=60";

const DAY = { weekday: "short", day: "numeric", month: "short", timeZone: TIME_ZONE } as const;
const TIME = { hour: "numeric", minute: "2-digit", timeZone: TIME_ZONE } as const;

/** The brand lockup from /public, fetched once per server instance and origin. Null when it can't be loaded. */
const logoCache = new Map<string, Promise<string | null>>();
function loadLogo(origin: string | null): Promise<string | null> {
  if (!origin) return Promise.resolve(null);
  let pending = logoCache.get(origin);
  if (!pending) {
    pending = fetch(new URL("/brand/lockup-en.png", origin))
      .then(async (res) => {
        if (!res.ok) return null;
        return `data:image/png;base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
      })
      .catch(() => null);
    logoCache.set(origin, pending);
  }
  return pending.then((logo) => {
    if (logo === null) logoCache.delete(origin); // try again next time
    return logo;
  });
}

async function ogText(): Promise<{ text: OgText; brand: string }> {
  const messages = await loadMessages("en");
  const share = createTranslator({ locale: "en", messages, namespace: "share.og" });
  const ui = createTranslator({ locale: "en", messages, namespace: "ui" });
  const card = createTranslator({ locale: "en", messages, namespace: "ui.planCard" });
  const day = new Intl.DateTimeFormat("en-US", DAY);
  const time = new Intl.DateTimeFormat("en-US", TIME);
  const money = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "PKR",
    maximumFractionDigits: 0,
  });
  return {
    brand: createTranslator({ locale: "en", messages, namespace: "brand" })("name"),
    text: {
      genericTitle: share("genericTitle"),
      genericSubtitle: share("genericSubtitle"),
      full: share("full"),
      free: card("free"),
      spotsLeft: (count) => share("spotsLeft", { count }),
      when: (date) => ui("dateAndTime", { date: day.format(date), time: time.format(date) }),
      cost: (pkr) => card("perPerson", { amount: money.format(pkr) }),
    },
  };
}

/**
 * Link-preview image for a plan: GET /api/og?plan=<id>. Always the LOGGED-OUT view (no cookies are read),
 * so WhatsApp, Instagram and a signed-in user see the same thing and nothing private can leak into it.
 * Restricted (women-only / men-only), missing and malformed ids all get the same generic Mahol card.
 */
export const GET = withRequestContext("/api/og", async (request: Request) => {
  const url = new URL(request.url);
  const id = url.searchParams.get("plan");

  let plan: PublicPlan | null = null;
  let failed = false;
  if (id !== null && uuidSchema.safeParse(id).success) {
    try {
      plan = await getAnonPublicPlan(id);
    } catch (error) {
      failed = true;
      logger.error("og: loading plan failed", { error });
    }
  }

  const coverSource = ogCoverSource(plan, process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
  const assetOrigin = ogAssetOrigin({
    siteUrl: process.env.NEXT_PUBLIC_SITE_URL,
    vercelUrl: process.env.VERCEL_URL,
    requestOrigin: url.origin,
  });
  const [{ text, brand }, logo, cover] = await Promise.all([
    ogText(),
    loadLogo(assetOrigin),
    // Library covers are static assets on our own origin; uploads use the Supabase URL in coverSource.
    coverSource?.kind === "library" && !assetOrigin
      ? Promise.resolve(null)
      : loadOgCover(coverSource, assetOrigin ?? url.origin),
  ]);
  const card = buildOgCard(plan, text);
  const tintKey = plan && !plan.restricted ? categoryTintKey(plan.category_slug) : null;
  const tint = tintKey ? color.cat[tintKey] : color.sand;

  return new ImageResponse(
    <OgCardView
      card={card}
      logo={logo}
      brand={brand}
      cover={cover}
      tint={tint}
      coverColor={coverSource?.color ?? null}
    />,
    {
      ...OG_SIZE,
      headers: { "Cache-Control": plan && !failed ? CACHE_OK : CACHE_FALLBACK },
    },
  );
});
