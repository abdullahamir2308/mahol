import { color } from "@mahol/ui/tokens";
import type { OgCard } from "../_lib/card";
import { OG_COVER } from "../_lib/cover";

export const OG_SIZE = { width: 1200, height: 630 } as const;

const MAX_DOTS = 12;
/** In the plan card's text column (540px wide) the meter has room for ten dots. */
const PLAN_MAX_DOTS = 10;

/** Filled dots for taken spots, open orange rings for free ones (the brand's spots meter). */
function Dots({
  filled,
  total,
  max = MAX_DOTS,
  size = 30,
}: {
  filled: number;
  total: number;
  max?: number;
  size?: number;
}) {
  const count = Math.min(total, max);
  const taken = total <= max ? filled : Math.round((filled / total) * max);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: Math.round(size / 3) }}>
      {Array.from({ length: count }, (_, i) => (
        <svg key={i} width={size} height={size} viewBox="0 0 12 12">
          {i < taken ? (
            <circle cx="6" cy="6" r="5" fill={color.ink} />
          ) : (
            <circle cx="6" cy="6" r="4" fill="none" stroke={color.accent} strokeWidth="2" />
          )}
        </svg>
      ))}
    </div>
  );
}

/** The six-dot mark, for the photo-less fallback panel (geometry from brand/app-icon.png). */
function MarkSvg({ size }: { size: number }) {
  const points = [-90, -30, 30, 90, 150, 210].map((a) => {
    const r = (a * Math.PI) / 180;
    return { a, x: 130 + 99 * Math.cos(r), y: 130 + 99 * Math.sin(r) };
  });
  return (
    <svg width={size} height={size} viewBox="0 0 260 260">
      {points.map(({ a, x, y }) =>
        a === -30 ? (
          <circle key={a} cx={x} cy={y} r={25} fill="none" stroke={color.accent} strokeWidth={8} />
        ) : (
          <circle key={a} cx={x} cy={y} r={28.5} fill={color.ink} />
        ),
      )}
    </svg>
  );
}

/**
 * Plan preview v2 (design.md 2.7.6): the cover photo on the start 55%, the plan on cream paper at
 * the end (category, title, when and where, the spots meter, cost) under a small brand lockup.
 */
function PlanOg({
  card,
  cover,
  coverColor,
  tint,
  logo,
  brand,
}: {
  card: Extract<OgCard, { kind: "plan" }>;
  cover: string | null;
  coverColor: string | null;
  tint: string;
  logo: string | null;
  brand: string;
}) {
  return (
    <div style={{ display: "flex", width: "100%", height: "100%", background: color.canvas }}>
      <div
        style={{
          display: "flex",
          width: OG_COVER.width,
          height: OG_COVER.height,
          alignItems: "center",
          justifyContent: "center",
          background: cover ? (coverColor ?? tint) : tint,
        }}
      >
        {cover ? (
          // eslint-disable-next-line @next/next/no-img-element -- rendered by Satori, not the browser
          <img src={cover} width={OG_COVER.width} height={OG_COVER.height} alt="" />
        ) : (
          <MarkSvg size={220} />
        )}
      </div>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          flex: 1,
          padding: "44px 48px",
          color: color.ink,
        }}
      >
        <div
          style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 28 }}
        >
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- rendered by Satori, not the browser
            <img src={logo} width={169} height={55} alt={brand} />
          ) : (
            <div style={{ display: "flex", fontSize: 40 }}>{brand}</div>
          )}
          <div
            style={{
              display: "flex",
              padding: "6px 18px",
              borderRadius: 999,
              fontSize: 24,
              background: tint,
            }}
          >
            {card.category}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div
              style={{
                display: "flex",
                fontSize: card.title.length > 40 ? 40 : card.title.length > 22 ? 48 : 56,
                fontWeight: 700,
                lineHeight: 1.12,
              }}
            >
              {card.title}
            </div>
            <div style={{ display: "flex", fontSize: 28 }}>{card.when}</div>
            {card.where ? (
              <div style={{ display: "flex", fontSize: 28, color: color.muted }}>{card.where}</div>
            ) : null}
          </div>
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 12,
            borderTop: `2px solid ${color.line}`,
            paddingTop: 22,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <Dots
              filled={card.spots.filled}
              total={card.spots.total}
              max={PLAN_MAX_DOTS}
              size={24}
            />
            <div style={{ display: "flex", fontSize: 28, color: color.accentText }}>
              {card.spots.label}
            </div>
          </div>
          <div style={{ display: "flex", fontSize: 28, fontWeight: 700 }}>{card.cost}</div>
        </div>
      </div>
    </div>
  );
}

/**
 * The 1200x630 link-preview card (design.md 2.2: cream paper, ink text, one orange accent, the
 * six-dot lockup). Satori renders flexbox only, so every container sets `display: flex`. Plans use
 * the photo-led layout; the generic card (missing and restricted plans) has no photo.
 */
export function OgCardView({
  card,
  logo,
  brand,
  cover = null,
  coverColor = null,
  tint = color.sand,
}: {
  card: OgCard;
  logo: string | null;
  brand: string;
  /** JPEG data URL of the plan's cover (660x630), or null for the tinted fallback. */
  cover?: string | null;
  /** The photo's dominant colour, behind it while it renders. */
  coverColor?: string | null;
  /** The category tint: the category pill, and the panel when there is no photo. */
  tint?: string;
}) {
  if (card.kind === "plan") {
    return (
      <PlanOg
        card={card}
        cover={cover}
        coverColor={coverColor}
        tint={tint}
        logo={logo}
        brand={brand}
      />
    );
  }
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "100%",
        height: "100%",
        padding: 64,
        background: color.canvas,
        color: color.ink,
      }}
    >
      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element -- rendered by Satori, not the browser
        <img src={logo} width={277} height={90} alt={brand} />
      ) : (
        <div style={{ display: "flex", fontSize: 56, color: color.ink }}>{brand}</div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ display: "flex", fontSize: 84, lineHeight: 1.1 }}>{card.title}</div>
        <div style={{ display: "flex", fontSize: 40, color: color.muted }}>{card.subtitle}</div>
      </div>
      <div style={{ display: "flex", alignSelf: "flex-end" }}>
        <MarkSvg size={96} />
      </div>
    </div>
  );
}
