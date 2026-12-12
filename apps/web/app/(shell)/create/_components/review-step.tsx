"use client";

import { perPersonCost, type PlanStep } from "@mahol/core";
import { Button } from "@mahol/ui";
import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { PlanFormValues } from "../_lib/form";
import type { CategoryOption } from "./plan-form";

interface Row {
  key: string;
  label: string;
  value: ReactNode;
  /** The step where this is edited. */
  step: PlanStep;
  note?: string;
}

/** Step 5: everything the host chose, with a way back to each part, before it goes live. */
export function ReviewStep({
  values,
  categories,
  cities,
  live,
  format,
  onChange,
}: {
  values: PlanFormValues;
  categories: CategoryOption[];
  cities: { value: string; label: string }[];
  live: boolean;
  format: { when: (iso: string) => string; money: (amount: number) => string };
  onChange: (step: PlanStep) => void;
}) {
  const t = useTranslations("create.review");
  const tAudience = useTranslations("create.audience");
  const tSpots = useTranslations("create.spots");
  const tSkill = useTranslations("plan.skill");
  const tWhat = useTranslations("create.what");

  const notSet = t("notSet");
  const perPerson = perPersonCost(values.costTotal, values.capacity);
  const city = cities.find((c) => c.value === values.cityId)?.label;
  const category = categories.find((c) => c.id === values.categoryId)?.name;
  const when = values.startsAt
    ? values.endsAt
      ? `${format.when(values.startsAt)} → ${format.when(values.endsAt)}`
      : format.when(values.startsAt)
    : notSet;

  const rows: Row[] = [
    { key: "category", label: t("category"), value: category ?? notSet, step: "what" },
    { key: "title", label: t("title"), value: values.title || notSet, step: "what" },
    { key: "skill", label: tWhat("skill"), value: tSkill(values.skillLevel), step: "what" },
    { key: "when", label: t("when"), value: when, step: "when" },
    {
      key: "where",
      label: t("where"),
      value: [values.areaName, city].filter(Boolean).join(" · ") || notSet,
      step: "when",
    },
    {
      key: "meeting",
      label: t("meeting"),
      value: values.meetingPoint || notSet,
      step: "when",
      note: t("meetingNote"),
    },
    {
      key: "spots",
      label: t("spots"),
      value: values.capacity !== null ? t("spotsValue", { count: values.capacity }) : notSet,
      step: "spots",
    },
    {
      key: "cost",
      label: t("cost"),
      value: perPerson > 0 ? t("perPerson", { amount: format.money(perPerson) }) : t("free"),
      step: "spots",
      note: values.costNote || undefined,
    },
    {
      key: "join",
      label: t("join"),
      value: values.joinMode === "open" ? tSpots("open") : tSpots("approval"),
      step: "spots",
    },
    {
      key: "audience",
      label: t("audience"),
      value: values.audience ? tAudience(values.audience) : notSet,
      step: "audience",
    },
  ];

  return (
    <section aria-labelledby="plan-review-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 id="plan-review-heading" className="text-lg font-bold">
          {t("heading")}
        </h3>
        <p className="text-base text-muted">{t("intro")}</p>
      </div>
      <dl className="flex flex-col divide-y divide-line rounded-card border border-line bg-surface">
        {rows.map((row) => (
          <div key={row.key} className="flex items-start justify-between gap-3 p-4">
            <div className="flex min-w-0 flex-col gap-1">
              <dt className="text-sm font-medium text-muted">{row.label}</dt>
              <dd className="text-base break-words text-ink" data-review={row.key}>
                {row.value}
              </dd>
              {row.note ? <p className="text-sm break-words text-muted">{row.note}</p> : null}
            </div>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onChange(row.step)}
              aria-label={`${t("change")}: ${row.label}`}
            >
              {t("change")}
            </Button>
          </div>
        ))}
      </dl>
      {!live ? (
        <p className="flex items-start gap-2 rounded-card bg-sand p-4 text-base text-ink">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          {t("audienceWarning")}
        </p>
      ) : null}
    </section>
  );
}
