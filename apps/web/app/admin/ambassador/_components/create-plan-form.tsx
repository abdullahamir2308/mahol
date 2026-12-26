"use client";

import { withBdiName } from "@/app/p/[id]/_lib/person-name";
import { ChoiceCards } from "@/app/(shell)/create/_components/fields";
import { TextareaField } from "@/app/(shell)/create/_components/textarea-field";
import type { CategoryOption } from "@/app/(shell)/create/_components/plan-form";
import {
  canHostAudienceFor,
  karachiDay,
  PLAN_AUDIENCES,
  PLAN_JOIN_MODES,
  PLAN_SKILL_LEVELS,
  requiredAudienceForCategory,
  validatePlanForHost,
  type PlanAudienceChoice,
  type PlanErrors,
  type PlanField,
  type PlanJoinMode,
  type PlanSkillLevel,
} from "@mahol/core";
import { Button, DateTimePicker, Input, Select, type SelectOption } from "@mahol/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { FormError } from "../../_components/form-error";
import { createPlanForHostAction, findHostsAction, type HostOption } from "../actions";

interface Values {
  categoryId: string;
  cityId: string;
  title: string;
  description: string;
  skillLevel: PlanSkillLevel;
  startsAt: string | null;
  endsAt: string | null;
  areaName: string;
  meetingPoint: string;
  mapsUrl: string;
  capacity: string;
  cost: string;
  costNote: string;
  joinMode: PlanJoinMode;
  audience: PlanAudienceChoice | null;
}

const EMPTY: Values = {
  categoryId: "",
  cityId: "",
  title: "",
  description: "",
  skillLevel: "any",
  startsAt: null,
  endsAt: null,
  areaName: "",
  meetingPoint: "",
  mapsUrl: "",
  capacity: "8",
  cost: "",
  costNote: "",
  joinMode: "approval",
  audience: null,
};

/** A whole number from text; anything else (empty, "7.5", "abc") is NaN so the plan rules report it. */
function whole(text: string, whenEmpty: number): number {
  const trimmed = text.trim();
  if (trimmed === "") return whenEmpty;
  return /^\d{1,9}$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

/** The form as the plan rules (validatePlan) read it: the same shape on the server. */
function toRuleInput(values: Values): Record<string, unknown> {
  const multiDay =
    values.startsAt !== null &&
    values.endsAt !== null &&
    karachiDay(values.endsAt) > karachiDay(values.startsAt);
  return {
    categoryId: values.categoryId,
    cityId: values.cityId,
    title: values.title,
    description: values.description,
    skillLevel: values.skillLevel,
    startsAt: values.startsAt ?? "",
    isMultiDay: multiDay,
    endsAt: values.endsAt,
    areaName: values.areaName,
    meetingPoint: values.meetingPoint,
    mapsUrl: values.mapsUrl,
    capacity: whole(values.capacity, Number.NaN),
    costPerPersonPkr: whole(values.cost, 0),
    costNote: values.costNote,
    joinMode: values.joinMode,
    audience: values.audience,
  };
}

/** Plan on behalf of a verified host: pick the host, fill the plan, publish. */
export function CreatePlanForm({
  cities,
  categories,
  nowIso,
}: {
  cities: SelectOption[];
  categories: CategoryOption[];
  nowIso: string;
}) {
  const t = useTranslations("admin.ambassador.create");
  const te = useTranslations("admin.errors");
  const tp = useTranslations("admin.planErrors");
  const tu = useTranslations("ui.audience");

  const [host, setHost] = useState<HostOption | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<HostOption[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, startSearch] = useTransition();

  const [values, setValues] = useState<Values>(EMPTY);
  const [errors, setErrors] = useState<PlanErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ planId: string; host: string } | null>(null);
  const [pending, startSubmit] = useTransition();
  const summaryRef = useRef<HTMLDivElement>(null);
  const showSummary = Object.keys(errors).length > 0 || formError !== null;
  useEffect(() => {
    if (showSummary) summaryRef.current?.focus();
  }, [showSummary, errors, formError]);

  const set = <K extends keyof Values>(key: K, value: Values[K]) => {
    setValues((current) => ({ ...current, [key]: value }));
    const field: PlanField | undefined =
      key === "cost"
        ? "costPerPersonPkr"
        : key === "meetingPoint"
          ? "meetingPoint"
          : (key as PlanField);
    if (errors[field]) setErrors((current) => ({ ...current, [field]: undefined }));
  };
  const err = (field: PlanField) => (errors[field] ? tp(errors[field]) : undefined);

  const categorySlug = categories.find((c) => c.id === values.categoryId)?.slug ?? null;
  const forced = requiredAudienceForCategory(categorySlug);

  function search(event?: FormEvent) {
    event?.preventDefault();
    const text = query.trim();
    if (text === "") return;
    setSearchError(null);
    startSearch(async () => {
      let result;
      try {
        result = await findHostsAction({ query: text });
      } catch {
        setSearchError(te("network"));
        return;
      }
      if (result.ok) setResults(result.hosts);
      else setSearchError(te(result.code));
    });
  }

  function chooseHost(next: HostOption) {
    setHost(next);
    setResults(null);
    setErrors({});
    setFormError(null);
    // Keep an audience choice only while this host may use it.
    setValues((v) => ({
      ...v,
      // The host's own city, if it is one of the focus cities offered here.
      cityId: v.cityId || (cities.some((c) => c.value === next.cityId) && next.cityId) || "",
      audience: v.audience && canHostAudienceFor(v.audience, next.gender) ? v.audience : null,
    }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!host) return;
    setFormError(null);
    const input = toRuleInput(values);
    // Same rules as the server, judged with the HOST's gender: a quick answer before the round trip.
    const check = validatePlanForHost(input, {
      now: new Date(),
      hostGender: host.gender,
      categorySlug,
    });
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    startSubmit(async () => {
      let result;
      try {
        result = await createPlanForHostAction({ hostId: host.id, values: input });
      } catch {
        setFormError(te("network"));
        return;
      }
      if (result.ok) {
        setCreated({ planId: result.planId, host: host.name ?? t("hostPrivate") });
      } else if ("errors" in result) {
        setErrors(result.errors);
      } else {
        setFormError(te(result.code));
      }
    });
  }

  if (created) {
    return (
      <div
        className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5"
        role="status"
        data-testid="create-success"
      >
        <p className="text-heading">
          {withBdiName((host) => t("success", { host }), created.host)}
        </p>
        <div className="flex flex-wrap gap-2">
          <Link
            href={`/p/${created.planId}`}
            className="inline-flex min-h-11 items-center rounded-pill bg-ink px-5 text-base font-medium text-canvas"
          >
            {t("viewPlan")}
          </Link>
          <Button
            variant="secondary"
            onClick={() => {
              setCreated(null);
              setValues({ ...EMPTY, cityId: values.cityId });
            }}
          >
            {t("another")}
          </Button>
        </div>
      </div>
    );
  }

  const audienceOptions = PLAN_AUDIENCES.map((value) => {
    const allowed = host ? canHostAudienceFor(value, host.gender) : false;
    const lockedByCategory = forced !== null && value !== forced;
    const disabled = !allowed || lockedByCategory;
    return {
      value,
      label: tu(value),
      disabled,
      ...(disabled ? { disabledReason: t("audienceNotAvailable") } : {}),
    };
  });

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="host-heading" className="flex flex-col gap-3">
        {host ? (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-4"
            data-testid="selected-host"
          >
            <div className="flex flex-col">
              <h2 id="host-heading" className="text-card-title">
                {withBdiName((name) => t("hostSelected", { name }), host.name ?? t("hostPrivate"))}
              </h2>
              {host.phoneLast4 ? (
                <p className="text-meta text-muted">{t("hostPhone", { last4: host.phoneLast4 })}</p>
              ) : host.emailHint ? (
                <bdi dir="ltr" className="text-meta text-muted">
                  {host.emailHint}
                </bdi>
              ) : null}
              {host.nameHidden ? (
                <p className="text-meta text-muted">{t("hostPrivateNote")}</p>
              ) : null}
            </div>
            <Button variant="secondary" onClick={() => setHost(null)}>
              {t("hostChange")}
            </Button>
          </div>
        ) : (
          <>
            <h2 id="host-heading" className="text-card-title">
              {t("hostSearch")}
            </h2>
            <form
              onSubmit={search}
              role="search"
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
            >
              <Input
                label={t("hostSearch")}
                hint={t("hostSearchHint")}
                type="search"
                autoComplete="off"
                maxLength={254}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="sm:flex-1"
              />
              <Button type="submit" loading={searching} disabled={query.trim() === ""}>
                {t("hostSearchButton")}
              </Button>
            </form>
            {searchError ? <FormError>{searchError}</FormError> : null}
            {results ? (
              results.length === 0 ? (
                <p className="text-body text-muted" role="status">
                  {t("hostNone")}
                </p>
              ) : (
                <ul
                  aria-label={t("hostResults")}
                  className="flex flex-col gap-2"
                  data-testid="host-results"
                >
                  {results.map((option) => (
                    <li key={option.id}>
                      <button
                        type="button"
                        onClick={() => chooseHost(option)}
                        className="flex min-h-11 w-full flex-col items-start rounded-card border border-line bg-surface p-3 text-start hover:bg-sand"
                      >
                        <span className="text-body font-medium">
                          <bdi>{option.name ?? t("hostPrivate")}</bdi>
                        </span>
                        {option.phoneLast4 ? (
                          <span className="text-meta text-muted">
                            {t("hostPhone", { last4: option.phoneLast4 })}
                          </span>
                        ) : option.emailHint ? (
                          <bdi dir="ltr" className="text-meta text-muted">
                            {option.emailHint}
                          </bdi>
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              )
            ) : null}
          </>
        )}
      </section>

      {host ? (
        <form onSubmit={submit} noValidate className="flex flex-col gap-5">
          {showSummary ? (
            <div ref={summaryRef} tabIndex={-1} className="outline-none">
              <FormError>{formError ?? t("fixErrors")}</FormError>
            </div>
          ) : null}

          <Select
            name="categoryId"
            label={t("category")}
            options={categories.map((c) => ({ value: c.id, label: c.name }))}
            value={values.categoryId}
            onValueChange={(v) => set("categoryId", v)}
            error={err("categoryId")}
            required
          />
          <Select
            name="cityId"
            label={t("city")}
            hint={t("cityHint")}
            options={cities}
            value={values.cityId}
            onValueChange={(v) => set("cityId", v)}
            error={err("cityId")}
            required
          />
          <Input
            name="title"
            label={t("titleField")}
            autoComplete="off"
            value={values.title}
            onChange={(e) => set("title", e.target.value)}
            error={err("title")}
            required
          />
          <TextareaField
            name="description"
            label={t("description")}
            optional
            rows={3}
            value={values.description}
            onChange={(e) => set("description", e.target.value)}
            error={err("description")}
          />
          <DateTimePicker
            name="startsAt"
            label={t("startsAt")}
            value={values.startsAt}
            onValueChange={(v) => set("startsAt", v)}
            min={nowIso}
            error={err("startsAt")}
            required
          />
          <DateTimePicker
            name="endsAt"
            label={t("endsAt")}
            optional
            value={values.endsAt}
            onValueChange={(v) => set("endsAt", v)}
            min={values.startsAt ?? nowIso}
            error={err("endsAt")}
          />
          <Input
            name="areaName"
            label={t("area")}
            hint={t("areaHint")}
            autoComplete="off"
            value={values.areaName}
            onChange={(e) => set("areaName", e.target.value)}
            error={err("areaName")}
            required
          />
          <TextareaField
            name="meetingPoint"
            label={t("meetingPoint")}
            hint={t("meetingPointHint")}
            rows={2}
            value={values.meetingPoint}
            onChange={(e) => set("meetingPoint", e.target.value)}
            error={err("meetingPoint")}
            required
          />
          <Input
            name="mapsUrl"
            label={t("mapsUrl")}
            type="url"
            optional
            autoComplete="off"
            dir="ltr"
            value={values.mapsUrl}
            onChange={(e) => set("mapsUrl", e.target.value)}
            error={err("mapsUrl")}
          />
          <div className="grid gap-5 sm:grid-cols-2">
            <Input
              name="capacity"
              label={t("capacity")}
              inputMode="numeric"
              autoComplete="off"
              value={values.capacity}
              onChange={(e) => set("capacity", e.target.value)}
              error={err("capacity")}
              required
            />
            <Input
              name="cost"
              label={t("cost")}
              inputMode="numeric"
              autoComplete="off"
              optional
              value={values.cost}
              onChange={(e) => set("cost", e.target.value)}
              error={err("costPerPersonPkr")}
            />
          </div>
          <Input
            name="costNote"
            label={t("costNote")}
            optional
            autoComplete="off"
            value={values.costNote}
            onChange={(e) => set("costNote", e.target.value)}
            error={err("costNote")}
          />
          <ChoiceCards
            name="audience"
            legend={t("audience")}
            hint={t("audienceHint")}
            value={values.audience}
            onValueChange={(v) => set("audience", v)}
            options={audienceOptions}
            error={err("audience")}
          />
          <Select
            name="joinMode"
            label={t("joinMode")}
            options={PLAN_JOIN_MODES.map((value) => ({ value, label: t(`join.${value}`) }))}
            value={values.joinMode}
            onValueChange={(v) => set("joinMode", v as PlanJoinMode)}
            error={err("joinMode")}
            required
          />
          <Select
            name="skillLevel"
            label={t("skill")}
            options={PLAN_SKILL_LEVELS.map((value) => ({ value, label: t(`skills.${value}`) }))}
            value={values.skillLevel}
            onValueChange={(v) => set("skillLevel", v as PlanSkillLevel)}
            error={err("skillLevel")}
            required
          />
          <div>
            <Button type="submit" size="lg" loading={pending}>
              {t("submit")}
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-body text-muted">{t("pickHostFirst")}</p>
      )}
    </div>
  );
}
