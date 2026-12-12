import { color } from "@mahol/ui/tokens";
import type { OgCard } from "../_lib/card";

export const OG_SIZE = { width: 1200, height: 630 } as const;

const MAX_DOTS = 12;

/** Filled dots for taken spots, open orange rings for free ones (the brand's spots meter). */
function Dots({ filled, total }: { filled: number; total: number }) {
  const count = Math.min(total, MAX_DOTS);
  const taken = total <= MAX_DOTS ? filled : Math.round((filled / total) * MAX_DOTS);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      {Array.from({ length: count }, (_, i) => (
        <svg key={i} width="30" height="30" viewBox="0 0 12 12">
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

/**
 * The 1200x630 link-preview card (design.md 2.2: cream paper, ink text, one orange accent, the
 * six-dot lockup). Satori renders flexbox only, so every container sets `display: flex`.
 */
export function OgCardView({
  card,
  logo,
  brand,
}: {
  card: OgCard;
  logo: string | null;
  brand: string;
}) {
  const header = (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element -- rendered by Satori, not the browser
        <img src={logo} width={277} height={90} alt={brand} />
      ) : (
        <div style={{ display: "flex", fontSize: 56, color: color.ink }}>{brand}</div>
      )}
      {card.kind === "plan" ? (
        <div
          style={{
            display: "flex",
            padding: "10px 24px",
            border: `2px solid ${color.line}`,
            borderRadius: 999,
            fontSize: 30,
            color: color.ink,
            background: color.surface,
          }}
        >
          {card.category}
        </div>
      ) : null}
    </div>
  );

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
      {header}
      {card.kind === "generic" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "flex", fontSize: 84, lineHeight: 1.1 }}>{card.title}</div>
          <div style={{ display: "flex", fontSize: 40, color: color.muted }}>{card.subtitle}</div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div
            style={{
              display: "flex",
              fontSize: card.title.length > 36 ? 60 : 76,
              lineHeight: 1.1,
            }}
          >
            {card.title}
          </div>
          <div style={{ display: "flex", fontSize: 38 }}>{card.when}</div>
          {card.where ? (
            <div style={{ display: "flex", fontSize: 38, color: color.muted }}>{card.where}</div>
          ) : null}
        </div>
      )}
      {card.kind === "plan" ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: `2px solid ${color.line}`,
            paddingTop: 28,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
            <Dots filled={card.spots.filled} total={card.spots.total} />
            <div style={{ display: "flex", fontSize: 38 }}>{card.spots.label}</div>
          </div>
          <div style={{ display: "flex", fontSize: 38 }}>{card.cost}</div>
        </div>
      ) : (
        <div style={{ display: "flex" }} />
      )}
    </div>
  );
}
