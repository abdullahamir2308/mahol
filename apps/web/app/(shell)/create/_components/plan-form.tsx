"use client";

import { signInPath } from "@/lib/auth-paths";
import { reportError } from "@/lib/log-client";
import {
  PLAN_STEPS,
  PLAN_STEP_FIELDS,
  firstStepWithErrors,
  isAudienceLocked,
  requiredAudienceForCategory,
  validatePlan,
  validatePlanStep,
  type ExistingPlan,
  type Gender,
  type PlanErrors,
  type PlanField,
  type PlanLifecycleStatus,
  type PlanRuleContext,
  type PlanStep,
} from "@mahol/core";
import { TIME_ZONE } from "@mahol/i18n";
import { Button, buttonClassName, Sheet, useToast, type SelectOption } from "@mahol/ui";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { ShareActions } from "@/app/p/[id]/_components/share-actions";
import { savePlanAction, type SavePlanResult } from "../actions";
import type { PlanFormErrorCode } from "../_lib/errors";
import { toRuleInput, type PlanFormValues } from "../_lib/form";
import type { SharePayload } from "../_lib/share-payload";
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
  cities: SelectOption[];
  categories: CategoryOption[];
  /** Server time, so the earliest start is the same on the server and in the browser. */
  nowIso: string;
}

type Intent = "draft" | "publish";

const STEP_FOCUS_PREFIX = "plan-";

/** S6: the five-step create and edit form. Validates each step with the shared plan rules. */
export function PlanForm(props: PlanFormProps) {
  const { initial, hostGender, categories, existing, planStatus } = props;
  const t = useTranslations("create");
  const format = useFormatter();
  const router = useRouter();
  const { toast } = useToast();

  const [values, setValues] = useState<PlanFormValues>(initial);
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
  const headingRef = useRef<HTMLHeadingElement>(null);

  const live = status !== null && status !== "draft";
  const stepIndex = PLAN_STEPS.indexOf(step);
  const slug = categories.find((c) => c.id === values.categoryId)?.slug ?? null;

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

  function next() {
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
    if (step !== "review") next();
  }

  function submit(intent: Intent) {
    if (pending) return;
    const mode = intent === "publish" || live ? "publish" : "draft";
    const checked = validatePlan(toRuleInput({ ...values }), context(), mode);
    if (!checked.ok) {
      showErrors(checked.errors);
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(intent);
    startTransition(async () => {
      let result: SavePlanResult;
      try {
        result = await savePlanAction({ planId, intent, values });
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
      if (result.publishedNow && result.share) {
        setShare(result.share);
      } else if (intent === "draft" && !live) {
        toast({ title: t("saved.draft"), tone: "success" });
      } else {
        toast({ title: t("saved.changes"), tone: "success" });
        router.push(`/p/${result.planId}`);
      }
    });
  }

  const stepProps: StepProps = {
    values,
    errors,
    set,
    setCategory,
    hostGender,
    cities: props.cities,
    categories,
    nowIso: props.nowIso,
    slug,
    audienceLocked: isAudienceLocked(status),
    spotsTaken: existing?.spotsTaken ?? 0,
  };

  const stepName = t(`steps.${step}`);
  const title = props.planId ? t("editTitle") : t("title");

  return (
    <>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-6" data-step={step}>
        <header className="flex flex-col gap-3">
          <h1 className="text-2xl font-bold">{title}</h1>
          <nav aria-label={t("stepper.label")}>
            <ol className="flex gap-1.5">
              {PLAN_STEPS.map((name, index) => (
                <li
                  key={name}
                  aria-current={name === step ? "step" : undefined}
                  className={
                    index <= stepIndex
                      ? "h-1.5 flex-1 rounded-pill bg-ink"
                      : "h-1.5 flex-1 rounded-pill bg-line"
                  }
                >
                  <span className="sr-only">{t(`steps.${name}`)}</span>
                </li>
              ))}
            </ol>
          </nav>
          <p className="text-sm font-medium text-muted" aria-live="polite">
            {t("stepper.progress", { current: stepIndex + 1, total: PLAN_STEPS.length })}
          </p>
          <h2 ref={headingRef} tabIndex={-1} className="text-xl font-bold outline-none">
            {stepName}
          </h2>
        </header>

        {step === "what" ? <StepWhat {...stepProps} /> : null}
        {step === "when" ? <StepWhen {...stepProps} /> : null}
        {step === "spots" ? <StepSpots {...stepProps} /> : null}
        {step === "audience" ? <StepAudience {...stepProps} /> : null}
        {step === "review" ? (
          <ReviewStep
            values={values}
            categories={categories}
            cities={props.cities}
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
          <p role="alert" className="text-base font-medium text-accent-text">
            {t(`errors.${formError}`)}
          </p>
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
                  onClick={() => submit("draft")}
                >
                  {t("review.saveDraft")}
                </Button>
              ) : null}
              <Button type="button" onClick={next} disabled={pending}>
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
                  onClick={() => submit("draft")}
                >
                  {t("review.saveChanges")}
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    loading={busy === "draft"}
                    disabled={pending}
                    onClick={() => submit("draft")}
                  >
                    {t("review.saveDraft")}
                  </Button>
                  <Button
                    type="button"
                    loading={busy === "publish"}
                    disabled={pending}
                    onClick={() => submit("publish")}
                  >
                    {t("review.publish")}
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
      </form>

      {share && planId ? (
        <ShareSheet planId={planId} share={share} onClose={() => router.push("/plans")} />
      ) : null}
    </>
  );
}

/** Shown right after publishing: WhatsApp first, then copy link (design.md §2.5 flow 2). */
function ShareSheet({
  planId,
  share,
  onClose,
}: {
  planId: string;
  share: SharePayload;
  onClose: () => void;
}) {
  const t = useTranslations("create.share");
  const tShare = useTranslations("share");

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title")}
      description={t("description")}
    >
      <div className="flex flex-col gap-5">
        <ShareActions
          url={share.url}
          title={share.title}
          message={share.message}
          whatsappHref={share.whatsappHref}
          labels={{
            title: tShare("title"),
            whatsapp: tShare("whatsapp"),
            copy: tShare("copy"),
            copied: tShare("copied"),
            copyFailed: tShare("copyFailed"),
            copyFailedHint: tShare("copyFailedHint"),
            more: tShare("more"),
          }}
        />
        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <Link href={`/p/${planId}`} className={buttonClassName({ variant: "secondary" })}>
            {t("view")}
          </Link>
          <Link
            href={`/plans/${planId}/requests`}
            className={buttonClassName({ variant: "secondary" })}
          >
            {t("requests")}
          </Link>
          <Link href="/plans" className={buttonClassName({ variant: "ghost" })}>
            {t("done")}
          </Link>
        </div>
      </div>
    </Sheet>
  );
}
