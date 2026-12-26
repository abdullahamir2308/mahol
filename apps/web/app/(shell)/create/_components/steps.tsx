"use client";

import {
  PLAN_SKILL_LEVELS,
  canHostAudience,
  requiredAudienceForCategory,
  type Gender,
  type PlanAudienceChoice,
  type PlanErrorCode,
  type PlanErrors,
} from "@mahol/core";
import {
  CategoryIcon,
  Chip,
  ChipGroup,
  CoverPicker,
  CostSplit,
  DateTimePicker,
  Input,
  Select,
  type CoverPickerProps,
} from "@mahol/ui";
import { Mars, Users, Venus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { PlanFormValues } from "../_lib/form";
import { CityField } from "@/components/cities/city-field";
import { ChoiceCards, FieldGroup, type ChoiceOption } from "./fields";
import { TextareaField } from "./textarea-field";
import type { CategoryOption } from "./plan-form";

export interface StepProps {
  values: PlanFormValues;
  errors: PlanErrors;
  set: <K extends keyof PlanFormValues>(key: K, value: PlanFormValues[K]) => void;
  setCategory: (categoryId: string) => void;
  hostGender: Gender;
  cityName: string;
  setCity: (cityId: string, name: string) => void;
  categories: CategoryOption[];
  nowIso: string;
  /** Slug of the chosen category (drives the Women's circles rule). */
  slug: string | null;
  audienceLocked: boolean;
  spotsTaken: number;
  /** Step 1's cover picker, wired to the form's cover state. */
  cover: Omit<CoverPickerProps, "categorySlug" | "id">;
}

/** Digits only: "1 0" and "10," both read as 10; empty is null. */
function parseCount(raw: string): number | null {
  const digits = raw.replace(/\D/g, "");
  return digits === "" ? null : Number(digits);
}

function useErrorText() {
  const t = useTranslations("create.errors");
  return (code: PlanErrorCode | undefined): string | undefined => (code ? t(code) : undefined);
}

function Stack({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-6">{children}</div>;
}

/** Step 1 "Cover & title": what kind of plan, its photo, title, details and skill level. */
export function StepWhat({ values, errors, set, setCategory, categories, cover, slug }: StepProps) {
  const t = useTranslations("create.what");
  const skill = useTranslations("plan.skill");
  const text = useErrorText();

  return (
    <Stack>
      <FieldGroup id="plan-categoryId" legend={t("category")} error={text(errors.categoryId)}>
        <ChipGroup
          label={t("category")}
          selectionMode="single"
          allowDeselect={false}
          options={categories.map((c) => ({
            value: c.id,
            label: c.name,
            icon: <CategoryIcon slug={c.slug} className="size-4" />,
          }))}
          value={values.categoryId ? [values.categoryId] : []}
          onValueChange={([id]) => {
            if (id) setCategory(id);
          }}
        />
      </FieldGroup>
      <FieldGroup id="plan-cover" legend={t("cover")}>
        <CoverPicker {...cover} categorySlug={slug} />
      </FieldGroup>
      <Input
        id="plan-title"
        name="title"
        label={t("title")}
        hint={t("titleHint")}
        autoComplete="off"
        value={values.title}
        onChange={(e) => set("title", e.target.value)}
        error={text(errors.title)}
        required
      />
      <TextareaField
        id="plan-description"
        name="description"
        label={t("description")}
        hint={t("descriptionHint")}
        optional
        rows={4}
        value={values.description}
        onChange={(e) => set("description", e.target.value)}
        error={text(errors.description)}
      />
      <Select
        id="plan-skillLevel"
        name="skillLevel"
        label={t("skill")}
        options={PLAN_SKILL_LEVELS.map((level) => ({ value: level, label: skill(level) }))}
        value={values.skillLevel}
        onValueChange={(v) => set("skillLevel", PLAN_SKILL_LEVELS.find((s) => s === v) ?? "any")}
        error={text(errors.skillLevel)}
      />
    </Stack>
  );
}

/** Step 2: city, time and place. The exact meeting point stays private until someone is approved. */
export function StepWhen({ values, errors, set, cityName, setCity, nowIso }: StepProps) {
  const t = useTranslations("create.when");
  const text = useErrorText();

  return (
    <Stack>
      <CityField
        id="plan-cityId"
        label={t("city")}
        placeholder={t("cityPlaceholder")}
        value={values.cityId}
        valueName={cityName}
        onChange={setCity}
        error={text(errors.cityId)}
      />
      <DateTimePicker
        id="plan-startsAt"
        name="startsAt"
        label={t("startsAt")}
        value={values.startsAt}
        onValueChange={(v) => set("startsAt", v)}
        min={nowIso}
        error={text(errors.startsAt)}
        required
      />
      <div className="flex flex-col gap-2">
        <Chip
          id="plan-isMultiDay"
          selected={values.isMultiDay}
          onClick={() => set("isMultiDay", !values.isMultiDay)}
          className="self-start"
        >
          {t("multiDay")}
        </Chip>
        <p className="text-sm text-muted">{t("multiDayHint")}</p>
      </div>
      <DateTimePicker
        id="plan-endsAt"
        name="endsAt"
        label={t("endsAt")}
        hint={t("endsAtHint")}
        optional={!values.isMultiDay}
        value={values.endsAt}
        onValueChange={(v) => set("endsAt", v)}
        min={values.startsAt ?? nowIso}
        error={text(errors.endsAt)}
        required={values.isMultiDay}
      />
      <Input
        id="plan-areaName"
        name="areaName"
        label={t("area")}
        hint={t("areaHint")}
        autoComplete="off"
        value={values.areaName}
        onChange={(e) => set("areaName", e.target.value)}
        error={text(errors.areaName)}
        required
      />
      <TextareaField
        id="plan-meetingPoint"
        name="meetingPoint"
        label={t("meetingPoint")}
        hint={t("meetingPointHint")}
        rows={2}
        value={values.meetingPoint}
        onChange={(e) => set("meetingPoint", e.target.value)}
        error={text(errors.meetingPoint)}
        required
      />
      <Input
        id="plan-mapsUrl"
        name="mapsUrl"
        type="url"
        dir="ltr"
        inputMode="url"
        autoComplete="off"
        label={t("mapsUrl")}
        hint={t("mapsUrlHint")}
        optional
        value={values.mapsUrl}
        onChange={(e) => set("mapsUrl", e.target.value)}
        error={text(errors.mapsUrl)}
      />
    </Stack>
  );
}

/** Step 3: spots, the cost split and how people join. */
export function StepSpots({ values, errors, set, spotsTaken }: StepProps) {
  const t = useTranslations("create.spots");
  const text = useErrorText();
  const people = values.capacity ?? 0;

  const joinOptions: ChoiceOption<"open" | "approval">[] = [
    { value: "approval", label: t("approval"), description: t("approvalHint") },
    { value: "open", label: t("open"), description: t("openHint") },
  ];

  return (
    <Stack>
      <Input
        id="plan-capacity"
        name="capacity"
        label={t("capacity")}
        hint={
          <>
            {t("capacityHint")}
            {spotsTaken > 0 ? <> {t("capacityTaken", { count: spotsTaken })}</> : null}
          </>
        }
        inputMode="numeric"
        autoComplete="off"
        dir="ltr"
        value={values.capacity === null ? "" : String(values.capacity)}
        onChange={(e) => set("capacity", parseCount(e.target.value))}
        error={text(errors.capacity)}
        required
      />
      <div id="plan-costPerPersonPkr" tabIndex={-1} className="outline-none">
        <CostSplit
          total={values.costTotal}
          people={people}
          onTotalChange={(total) => set("costTotal", total)}
          error={text(errors.costPerPersonPkr)}
        />
      </div>
      <Input
        id="plan-costNote"
        name="costNote"
        label={t("costNote")}
        hint={t("costNoteHint")}
        optional
        autoComplete="off"
        value={values.costNote}
        onChange={(e) => set("costNote", e.target.value)}
        error={text(errors.costNote)}
      />
      <ChoiceCards
        id="plan-joinMode"
        name="joinMode"
        legend={t("joinMode")}
        value={values.joinMode}
        onValueChange={(mode) => set("joinMode", mode)}
        options={joinOptions}
        error={text(errors.joinMode)}
      />
    </Stack>
  );
}

const AUDIENCES: readonly PlanAudienceChoice[] = ["women_only", "men_only", "family"];

/**
 * Step 4: who can join. Nothing is preselected (it cannot be changed after publishing). An option the
 * host cannot use stays visible with the reason, instead of silently disappearing.
 */
export function StepAudience({ values, errors, set, hostGender, slug, audienceLocked }: StepProps) {
  const t = useTranslations("create.audience");
  const text = useErrorText();
  const forced = requiredAudienceForCategory(slug);

  const icons: Record<PlanAudienceChoice, ReactNode> = {
    women_only: <Venus className="size-5" />,
    men_only: <Mars className="size-5" />,
    family: <Users className="size-5" />,
  };

  const options: ChoiceOption<PlanAudienceChoice>[] = AUDIENCES.map((audience) => {
    let disabledReason: string | undefined;
    if (audienceLocked) {
      if (values.audience !== audience) disabledReason = t("locked");
    } else if (forced !== null && audience !== forced) {
      disabledReason = t("womensCircles");
    } else if (!canHostAudience(audience, hostGender)) {
      disabledReason = audience === "women_only" ? t("needWoman") : t("needMan");
    }
    return {
      value: audience,
      label: t(audience),
      description: t(`${audience}Hint`),
      icon: icons[audience],
      disabled: disabledReason !== undefined,
      disabledReason,
    };
  });

  return (
    <ChoiceCards
      id="plan-audience"
      name="audience"
      legend={t("legend")}
      hint={t("hint")}
      value={values.audience}
      onValueChange={(audience) => set("audience", audience)}
      options={options}
      error={text(errors.audience)}
    />
  );
}
