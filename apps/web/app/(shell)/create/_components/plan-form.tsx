"use client";

import { signInPath } from "@/lib/auth-paths";
import { reportError } from "@/lib/log-client";
import {
  PLAN_STEPS,
  PLAN_STEP_FIELDS,
  firstStepWithErrors,
  isAudienceLocked,
  requiredAudienceForCategory,
  type ExistingPlan,
  type Gender,
  type PlanErrors,
  type PlanField,
  type PlanLifecycleStatus,
  type PlanRuleContext,
  type PlanStep,
} from "@mahol/core";
import { TIME_ZONE } from "@mahol/i18n";
import { Button, ProgressDots, useToast } from "@mahol/ui";
import { useFormatter, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type ComponentProps,
  type FormEvent,
} from "react";
import dynamic from "next/dynamic";
import { savePlanAction, type SavePlanResult } from "../actions";
import type { PlanFormErrorCode } from "../_lib/errors";
import { toRuleInput, type PlanFormValues } from "../_lib/form";
import type { HostCheck } from "../_lib/host-check";
import type { SharePayload } from "../_lib/share-payload";
import { useCover, type StoredCover } from "../_lib/use-cover";
import { HostCheckNotice } from "./host-check-notice";
import { PlanPreview, type PreviewInput } from "./plan-preview";
import type { ShareSheet as ShareSheetType } from "./share-sheet";
import { ReviewStep } from "./review-step";
import { StepAudience, StepSpots, StepWhat, StepWhen, type StepProps } from "./steps";

export interface CategoryOption {
  id: string;
  slug: string;
  name: string;
}

export interface PlanFormProps {
  /** Id of the stored plan being edited; null for a brand-new plan. */
  planId: string | null;
  /** Status of the stored plan; null for a brand-new plan. */
  planStatus: PlanLifecycleStatus | null;
  /** What the database holds, for the rules that depend on it (locked audience, spots taken). */
  existing: ExistingPlan | null;
  initial: PlanFormValues;
  hostGender: Gender;
  /** Name of `initial.cityId` in the viewer's language, or "". */
  cityName: string;
  categories: CategoryOption[];
  /** Server time, so the earliest start is the same on the server and in the browser. */
  nowIso: string;
  /** The stored cover (edit mode). */
  initialCover?: StoredCover | null;
  /** The host's ID has to be checked before a plan can go live: said up front, and drafts only. */
  hostCheck?: HostCheck;
  /** New plan for a crew: the crew's members are invited first when it is published (W2.4). */
  crewId?: string | null;
}

type Intent = "draft" | "publish";

const STEP_FOCUS_PREFIX = "plan-";

/**
 * The rules (zod) are about 30 KB gzipped and only run on "Next" and on save, so they load as their own chunk
 * right after the form shows. The server checks everything again (docs/DECISIONS.md D-13: /create budget).
 */
let rulesPromise: ReturnType<typeof importRules> | undefined;
const importRules = () => import("../_lib/rules");
const loadRules = () => (rulesPromise ??= importRules());

/** After publishing: the Radix dialog and the share buttons are only needed then. */
const ShareSheet = dynamic<ComponentProps<typeof ShareSheetType>>(
  () => import("./share-sheet").then((m) => m.ShareSheet),
  { ssr: false },
);

/** S6: the five-step create and edit form. Validates each step with the shared plan rules. */
export function PlanForm(props: PlanFormProps) {
  const { initial, hostGender, categories, existing, planStatus } = props;
  const t = useTranslations("create");
  const format = useFormatter();
  const router = useRouter();
  const { toast } = useToast();

  const [values, setValues] = useState<PlanFormValues>(initial);
  const [cityName, setCityName] = useState(props.cityName);
  const [errors, setErrors] = useState<PlanErrors>({});
  const [formError, setFormError] = useState<PlanFormErrorCode | null>(null);
  const [step, setStep] = useState<PlanStep>("what");
  const [planId, setPlanId] = useState<string | null>(props.planId);
  const [status, setStatus] = useState<PlanLifecycleStatus | null>(planStatus);
  const [share, setShare] = useState<SharePayload | null>(null);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<Intent | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ field: PlanField; nonce: number } | null>(
    null,
  );
  const [hostCheck, setHostCheck] = useState<HostCheck>(props.hostCheck ?? null);
  /** Where to go once the draft is saved, and whether that save found fields to fill in first. */
  const [leaving, setLeaving] = useState<{ to: string; blocked: boolean } | null>(null);
  /** The values as last stored, to know whether leaving would lose something. */
  const [stored, setStored] = useState(initial);
  const [blockedPublish, setBlockedPublish] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** A save whose plan is stored but whose cover upload failed: retry or skip, then finish. */
  const [coverPending, setCoverPending] = useState<{
    result: Extract<SavePlanResult, { status: "saved" }>;
    intent: Intent;
  } | null>(null);

  const live = status !== null && status !== "draft";
  const stepIndex = PLAN_STEPS.indexOf(step);
  const slug = categories.find((c) => c.id === values.categoryId)?.slug ?? null;
  const cover = useCover({ planId, categorySlug: slug, stored: props.initialCover ?? null });

  const context = (): PlanRuleContext => ({
    now: Date.now(),
    hostGender,
    categorySlug: slug,
    existing: existing && status ? { ...existing, status } : existing,
  });

  // Moving to another step puts the screen reader and the keyboard on its heading.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [step]);

  // After a failed check, focus the first field with an error (once its step is on screen).
  useEffect(() => {
    if (!focusRequest) return;
    document.getElementById(`${STEP_FOCUS_PREFIX}${focusRequest.field}`)?.focus();
  }, [focusRequest]);

  // Fetch the rules while the host fills in the first step.
  useEffect(() => {
    void loadRules();
  }, []);

  function set<K extends keyof PlanFormValues>(key: K, value: PlanFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key === "costTotal" ? "costPerPersonPkr" : key]: undefined }));
    setFormError(null);
  }

  function setCategory(categoryId: string) {
    const category = categories.find((c) => c.id === categoryId);
    setValues((v) => ({
      ...v,
      categoryId,
      // Women's circles are always women-only, so the audience follows the category.
      audience:
        category && requiredAudienceForCategory(category.slug) === "women_only" && !live
          ? "women_only"
          : v.audience,
    }));
    setErrors((e) => ({ ...e, categoryId: undefined, audience: undefined }));
    setFormError(null);
  }

  function showErrors(found: PlanErrors) {
    setErrors(found);
    const fields = Object.keys(found) as PlanField[];
    const target = firstStepWithErrors(found);
    if (target) setStep(target);
    // Fields of the step we are going to, in the order the step shows them.
    const first = target
      ? (PLAN_STEP_FIELDS[target].find((f) => found[f] !== undefined) ?? fields[0])
      : fields[0];
    if (first) setFocusRequest({ field: first, nonce: Date.now() });
  }

  async function next() {
    const { validatePlanStep } = await loadRules();
    const found = validatePlanStep(toRuleInput({ ...values }), context(), step, "publish");
    if (Object.keys(found).length > 0) {
      setErrors(found);
      const first = PLAN_STEP_FIELDS[step].find((f) => found[f] !== undefined);
      if (first) setFocusRequest({ field: first, nonce: Date.now() });
      return;
    }
    setErrors({});
    const following = PLAN_STEPS[stepIndex + 1];
    if (following) setStep(following);
  }

  function back() {
    const previous = PLAN_STEPS[stepIndex - 1];
    if (previous) setStep(previous);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Enter inside a field moves on; saving and publishing are explicit buttons on the last step.
    if (step !== "review") void next();
  }

  const submitting = useRef(false);

  async function submit(intent: Intent, to?: string) {
    if (pending || submitting.current) return;
    setLeaving(null);
    submitting.current = true;
    const { validatePlan } = await loadRules().finally(() => {
      submitting.current = false;
    });
    const mode = intent === "publish" || live ? "publish" : "draft";
    const checked = validatePlan(toRuleInput({ ...values }), context(), mode);
    if (!checked.ok) {
      showErrors(checked.errors);
      if (to) setLeaving({ to, blocked: true });
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(intent);
    startTransition(async () => {
      let result: SavePlanResult;
      try {
        result = await savePlanAction({ planId, intent, values, crewId: props.crewId ?? null });
      } catch (error) {
        reportError(error);
        setFormError(
          typeof navigator !== "undefined" && !navigator.onLine ? "network" : "save_failed",
        );
        setBusy(null);
        return;
      }
      setBusy(null);
      if (result.status === "invalid") {
        showErrors(result.errors);
        return;
      }
      if (result.status === "error") {
        if (result.code === "not_authenticated") {
          router.push(signInPath(window.location.pathname));
          return;
        }
        setFormError(result.code);
        return;
      }
      setPlanId(result.planId);
      setStatus(result.planStatus);
      setStored(values);
      if (result.hostCheckRequired) setHostCheck((known) => known ?? "needed");
      if (to) setLeaving({ to, blocked: false });
      if (!(await cover.save(result.planId))) {
        setCoverPending({ result, intent });
        return;
      }
      finish(result, intent, to);
    });
  }

  function finish(
    result: Extract<SavePlanResult, { status: "saved" }>,
    intent: Intent,
    to?: string,
  ) {
    setCoverPending(null);
    if (result.hostCheckRequired) {
      // Asked to publish, and it couldn't: the notice at the top has the link.
      setBlockedPublish(true);
      window.scrollTo({ top: 0 });
    } else if (result.publishedNow && result.share) {
      setShare(result.share);
    } else if (intent === "draft" && !live) {
      toast({ title: t("saved.draft"), tone: "success" });
      if (to) router.push(to);
    } else {
      toast({ title: t("saved.changes"), tone: "success" });
      router.push(`/p/${result.planId}`);
    }
  }

  function retryCover() {
    const pendingSave = coverPending;
    if (!pendingSave) return;
    startTransition(async () => {
      if (await cover.save(pendingSave.result.planId))
        finish(pendingSave.result, pendingSave.intent, leaving?.to);
    });
  }

  const stepProps: StepProps = {
    values,
    errors,
    set,
    setCategory,
    hostGender,
    cityName,
    setCity: (cityId, name) => {
      set("cityId", cityId);
      setCityName(name);
    },
    categories,
    nowIso: props.nowIso,
    slug,
    audienceLocked: isAudienceLocked(status),
    spotsTaken: existing?.spotsTaken ?? 0,
    cover: {
      value: cover.value,
      onChange: cover.change,
      onFile: cover.pick,
      library: cover.library,
      autoPreview: cover.autoPreview,
      status: cover.status,
      progress: cover.progress,
      error: cover.error,
      onRetry: coverPending ? retryCover : undefined,
      disabled: pending,
    },
  };

  const previewInput: PreviewInput = {
    title: values.title,
    startsAt: values.startsAt,
    area: values.areaName,
    city: cityName,
    categoryName: categories.find((c) => c.id === values.categoryId)?.name,
    categorySlug: slug,
    audience: values.audience,
    capacity: values.capacity,
    spotsTaken: existing?.spotsTaken ?? 0,
    costTotal: values.costTotal,
    cover: cover.preview,
    nowIso: props.nowIso,
  };

  const stepName = t(`steps.${step}`);
  const title = props.planId ? t("editTitle") : t("title");

  return (
    <>
      <div className="flex flex-col gap-8 lg:grid lg:grid-cols-12 lg:gap-12">
        <form
          noValidate
          onSubmit={onSubmit}
          className="flex min-w-0 flex-col gap-6 lg:col-span-7"
          data-step={step}
        >
          <header className="flex flex-col gap-4">
            <h1 className="text-title">{title}</h1>
            {hostCheck && !live ? (
              <HostCheckNotice
                state={hostCheck}
                saved={blockedPublish}
                incomplete={leaving?.blocked ?? false}
                disabled={pending}
                // Nothing written since the last save: a plain link. Otherwise the draft is saved first.
                onLeave={
                  values === stored && !cover.dirty ? undefined : (to) => void submit("draft", to)
                }
              />
            ) : null}
            <div className="flex items-center justify-between gap-3">
              <ProgressDots
                label={t("stepper.label")}
                steps={PLAN_STEPS.map((name) => t(`steps.${name}`))}
                current={stepIndex}
              />
              <p className="text-meta text-muted num" aria-live="polite">
                {t("stepper.progress", { current: stepIndex + 1, total: PLAN_STEPS.length })}
              </p>
            </div>
            <h2 ref={headingRef} tabIndex={-1} className="text-heading outline-none">
              {stepName}
            </h2>
          </header>

          {step === "what" ? <StepWhat {...stepProps} /> : null}
          {step === "when" ? <StepWhen {...stepProps} /> : null}
          {step === "spots" ? <StepSpots {...stepProps} /> : null}
          {step === "audience" ? <StepAudience {...stepProps} /> : null}
          {step === "review" ? (
            <div className="lg:hidden">
              <PlanPreview input={previewInput} withOg />
            </div>
          ) : null}
          {step === "review" ? (
            <ReviewStep
              values={values}
              categories={categories}
              city={cityName}
              live={live}
              format={{
                when: (iso) =>
                  format.dateTime(new Date(iso), {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                    hour: "numeric",
                    minute: "2-digit",
                    timeZone: TIME_ZONE,
                  }),
                money: (amount) =>
                  format.number(amount, {
                    style: "currency",
                    currency: "PKR",
                    maximumFractionDigits: 0,
                  }),
              }}
              onChange={(target) => setStep(target)}
            />
          ) : null}

          {formError ? (
            <p role="alert" className="text-body font-medium text-accent-text">
              {t(`errors.${formError}`)}
            </p>
          ) : null}

          {coverPending ? (
            <div
              role="alert"
              className="flex flex-col gap-3 rounded-tile border border-line bg-surface p-4"
            >
              <p className="text-body text-ink">{t("cover.failedSaved")}</p>
              <div className="flex flex-wrap gap-3">
                <Button type="button" onClick={retryCover} loading={pending}>
                  {t("cover.retry")}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={pending}
                  onClick={() => finish(coverPending.result, coverPending.intent, leaving?.to)}
                >
                  {t("cover.skip")}
                </Button>
              </div>
            </div>
          ) : null}

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
            {stepIndex > 0 ? (
              <Button type="button" variant="secondary" onClick={back} disabled={pending}>
                {t("stepper.back")}
              </Button>
            ) : (
              <span />
            )}
            {step !== "review" ? (
              <div className="flex flex-col gap-3 sm:flex-row">
                {!live ? (
                  <Button
                    type="button"
                    variant="secondary"
                    loading={busy === "draft"}
                    disabled={pending}
                    onClick={() => void submit("draft")}
                  >
                    {t("review.saveDraft")}
                  </Button>
                ) : null}
                <Button type="button" onClick={() => void next()} disabled={pending}>
                  {t("stepper.next")}
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-3 sm:flex-row">
                {live ? (
                  <Button
                    type="button"
                    loading={busy === "publish" || busy === "draft"}
                    disabled={pending}
                    onClick={() => void submit("draft")}
                  >
                    {t("review.saveChanges")}
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant={hostCheck ? "primary" : "secondary"}
                      loading={busy === "draft"}
                      disabled={pending}
                      onClick={() => void submit("draft")}
                    >
                      {t("review.saveDraft")}
                    </Button>
                    {/* No button that can only fail: the notice at the top says what is missing. */}
                    {hostCheck ? null : (
                      <Button
                        type="button"
                        loading={busy === "publish"}
                        disabled={pending}
                        onClick={() => void submit("publish")}
                      >
                        {t("review.publish")}
                      </Button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </form>
        <aside className="hidden lg:col-span-5 lg:block">
          <div className="sticky top-24 flex flex-col gap-3">
            <p className="text-meta text-muted">{t("preview.label")}</p>
            <PlanPreview input={previewInput} withOg={step === "review"} />
          </div>
        </aside>
      </div>

      {share && planId ? (
        <ShareSheet
          planId={planId}
          share={share}
          preview={previewInput}
          onClose={() => router.push("/plans")}
        />
      ) : null}
    </>
  );
}
