"use client";

import { CURRENCY } from "@mahol/i18n";
import { CircleAlert } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { parseRupees, splitCost } from "../lib/cost";
import { cn } from "../lib/cn";
import { Input } from "./input";

export interface CostSplitProps {
  /** Total cost in whole PKR. null = not entered yet. */
  total: number | null;
  /** People sharing the cost (usually the plan's capacity). */
  people: number;
  /** When given, the total becomes an editable PKR field (host creating a plan). Omit for a read-only summary. */
  onTotalChange?: (total: number | null) => void;
  /** Error for the total field (e.g. from form validation). */
  error?: string;
  className?: string;
}

/**
 * "Cost per person" card: total / people, rounded UP to the next whole rupee so the host never pays the
 * difference (a note says so). Free plans say "Free". PKR, no decimals.
 */
export function CostSplit({ total, people, onTotalChange, error, className }: CostSplitProps) {
  const t = useTranslations("ui.costSplit");
  const format = useFormatter();
  const money = (n: number) =>
    format.number(n, { style: "currency", currency: CURRENCY, maximumFractionDigits: 0 });
  const result = splitCost(total ?? 0, people);

  return (
    <div
      role="group"
      aria-label={t("title")}
      className={cn(
        "flex flex-col gap-4 rounded-card border border-line bg-surface p-4",
        className,
      )}
    >
      {onTotalChange ? (
        <Input
          label={t("totalLabel")}
          inputMode="numeric"
          autoComplete="off"
          dir="ltr"
          value={total === null ? "" : String(total)}
          onChange={(e) => onTotalChange(parseRupees(e.target.value))}
          error={error}
        />
      ) : null}

      <div aria-live="polite" className="flex flex-col gap-1">
        <p className="text-sm font-medium text-muted">{t("title")}</p>
        {result.kind === "split" ? (
          <>
            <p className="text-3xl font-bold text-ink" data-testid="per-person">
              {t("perPerson", { amount: money(result.perPerson) })}
            </p>
            <p className="text-base text-ink">
              {t("split", { total: money(result.total), people: result.people })}
            </p>
            {result.roundedUp ? <p className="text-sm text-muted">{t("roundedUp")}</p> : null}
          </>
        ) : result.kind === "free" ? (
          <p className="text-3xl font-bold text-ink">{t("free")}</p>
        ) : (
          <p className="flex items-start gap-1.5 text-base font-medium text-accent-text">
            <CircleAlert aria-hidden="true" className="mt-1 size-4 shrink-0" />
            {t("invalid")}
          </p>
        )}
      </div>
    </div>
  );
}
