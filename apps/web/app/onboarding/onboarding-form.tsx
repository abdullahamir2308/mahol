"use client";

import {
  firstErrorByField,
  onboardingSubmitSchema,
  type Gender,
  type OnboardingSubmitField,
  type ProfileLocale,
} from "@mahol/core";
import { Button, CategoryIconCircle, ChipGroup, Input, type ChipOption } from "@mahol/ui";
import { CityField } from "@/components/cities/city-field";
import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { completeOnboarding } from "./actions";
import { RequiredCheckbox, TermsCheckbox } from "./terms-checkbox";
import { toOnboardingErrors, type OnboardingErrorCode, type OnboardingErrors } from "./errors";

export interface InterestGroup {
  id: string;
  /** Category slug: picks the group's tint and icon. */
  slug?: string;
  label: string;
  options: ChipOption[];
}

export interface OnboardingValues {
  firstName: string;
  lastInitial: string;
  gender: Gender | null;
  isAdult: boolean | null;
  cityId: string;
  interestIds: string[];
  locale: ProfileLocale;
}

/** Fieldset with a visible legend, hint and error for chip-based choices. */
function ChoiceField({
  legend,
  hint,
  error,
  children,
}: {
  legend: string;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <fieldset
      className="flex flex-col gap-2"
      aria-describedby={error ? `${id}-error` : undefined}
      aria-invalid={error ? true : undefined}
    >
      <legend className="mb-1.5 text-base font-medium text-ink">{legend}</legend>
      {hint ? <p className="text-sm text-muted">{hint}</p> : null}
      {children}
      {error ? (
        <p
          id={`${id}-error`}
          role="alert"
          className="flex items-start gap-1.5 text-sm font-medium text-accent-text"
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}
    </fieldset>
  );
}

/** S3 onboarding form. Same zod schema as the server action; the server validates again. */
export function OnboardingForm({
  next,
  legalVersion,
  cityName: initialCityName,
  interestGroups,
  lockedGender,
  initial,
}: {
  next: string;
  /** The version of the terms and guidelines the box is ticked for (`get_legal_version`). */
  legalVersion: string;
  /** Name of `initial.cityId` in the viewer's language, or "". */
  cityName: string;
  interestGroups: InterestGroup[];
  lockedGender: Gender | null;
  initial: OnboardingValues;
}) {
  const t = useTranslations("onboarding");
  const tLocale = useTranslations("locale");
  const brand = useTranslations("brand")("name");
  const [values, setValues] = useState<OnboardingValues>(initial);
  const [cityName, setCityName] = useState(initialCityName);
  const router = useRouter();
  const [livesInPakistan, setLivesInPakistan] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [errors, setErrors] = useState<OnboardingErrors>({});
  const [pending, startTransition] = useTransition();

  const under18 = values.isAdult === false;
  const message = (code: OnboardingErrorCode | undefined) =>
    code ? t(`errors.${code}`, { brand }) : undefined;

  function set<K extends keyof OnboardingValues>(key: K, value: OnboardingValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined, form: undefined }));
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || under18) return;
    const submitted = { ...values, livesInPakistan, termsAccepted, legalVersion };
    const parsed = onboardingSubmitSchema.safeParse(submitted);
    if (!parsed.success) {
      const found = toOnboardingErrors(firstErrorByField<OnboardingSubmitField>(parsed.error));
      setErrors(found);
      const first = Object.keys(found)[0];
      if (first)
        document.getElementById(first === "termsAccepted" ? "onb-terms" : `onb-${first}`)?.focus();
      return;
    }
    startTransition(async () => {
      try {
        // On success the action redirects to `next`; it only returns when something is wrong.
        const result = await completeOnboarding(submitted, next);
        setErrors(result.errors);
        if (result.errors.termsAccepted === "terms_outdated") {
          // A newer version was published while this form was open: show it and ask again.
          setTermsAccepted(false);
          router.refresh();
        }
      } catch (err) {
        // redirect() is delivered as a thrown control-flow signal inside transitions; let it through.
        if (err && typeof err === "object" && "digest" in err) throw err;
        setErrors({ form: "network" });
      }
    });
  }

  const genderOptions: ChipOption[] = (["female", "male"] as const).map((g) => ({
    value: g,
    label: t(g),
    disabled: lockedGender !== null && lockedGender !== g,
  }));
  const ageOptions: ChipOption[] = [
    { value: "yes", label: t("ageYes") },
    { value: "no", label: t("ageNo") },
  ];
  const languageOptions: ChipOption[] = (["en", "ur"] as const).map((l) => ({
    value: l,
    label: tLocale(l),
  }));

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-title">{t("title")}</h1>
        <p className="text-body text-muted">{t("intro")}</p>
      </div>

      <ChoiceField legend={t("age")} error={under18 ? undefined : message(errors.isAdult)}>
        <div id="onb-isAdult" tabIndex={-1}>
          <ChipGroup
            label={t("age")}
            selectionMode="single"
            allowDeselect={false}
            options={ageOptions}
            value={values.isAdult === null ? [] : [values.isAdult ? "yes" : "no"]}
            onValueChange={([v]) => set("isAdult", v === undefined ? null : v === "yes")}
          />
        </div>
      </ChoiceField>

      {under18 ? (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-card border border-line bg-sand p-4"
        >
          <h2 className="text-heading">{t("under18Title", { brand })}</h2>
          <p className="text-body">{t("under18Body")}</p>
        </div>
      ) : (
        <>
          <Input
            id="onb-firstName"
            name="firstName"
            label={t("firstName")}
            autoComplete="given-name"
            maxLength={50}
            value={values.firstName}
            onChange={(e) => set("firstName", e.target.value)}
            error={message(errors.firstName)}
            required
          />
          <Input
            id="onb-lastInitial"
            name="lastInitial"
            label={t("lastInitial")}
            hint={t("lastInitialHint")}
            autoComplete="off"
            maxLength={2}
            value={values.lastInitial}
            onChange={(e) => set("lastInitial", e.target.value)}
            error={message(errors.lastInitial)}
            required
          />
          <ChoiceField
            legend={t("gender")}
            hint={lockedGender ? t("genderLocked") : t("genderHint")}
            error={message(errors.gender)}
          >
            <div id="onb-gender" tabIndex={-1}>
              <ChipGroup
                label={t("gender")}
                selectionMode="single"
                allowDeselect={false}
                options={genderOptions}
                value={values.gender ? [values.gender] : []}
                onValueChange={([v]) => set("gender", (v as Gender | undefined) ?? null)}
              />
            </div>
          </ChoiceField>
          <CityField
            id="onb-cityId"
            label={t("city")}
            placeholder={t("cityPlaceholder")}
            value={values.cityId}
            valueName={cityName}
            onChange={(cityId, name) => {
              set("cityId", cityId);
              setCityName(name);
            }}
            error={message(errors.cityId)}
            allowRequest
          />
          <RequiredCheckbox
            id="onb-livesInPakistan"
            name="livesInPakistan"
            testId="pakistan-checkbox"
            checked={livesInPakistan}
            onCheckedChange={(checked) => {
              setLivesInPakistan(checked);
              setErrors((e) => ({ ...e, livesInPakistan: undefined, form: undefined }));
            }}
            error={message(errors.livesInPakistan)}
          >
            {t("livesInPakistan")}
            <span className="block text-sm text-muted">{t("livesInPakistanHint", { brand })}</span>
          </RequiredCheckbox>
          <ChoiceField
            legend={t("interests")}
            hint={
              <>
                {t("interestsHint")}{" "}
                <span aria-live="polite" className="font-medium text-ink">
                  {t("interestsCount", { count: values.interestIds.length })}
                </span>
              </>
            }
            error={message(errors.interestIds)}
          >
            <div id="onb-interestIds" tabIndex={-1} className="flex flex-col gap-4">
              {interestGroups.map((group) => (
                <div key={group.id} className="flex flex-col gap-2">
                  <p className="flex items-center gap-2 text-meta font-medium text-ink">
                    <CategoryIconCircle slug={group.slug} size="sm" />
                    {group.label}
                  </p>
                  <ChipGroup
                    label={group.label}
                    options={group.options}
                    value={values.interestIds}
                    onValueChange={(ids) => set("interestIds", ids)}
                  />
                </div>
              ))}
            </div>
          </ChoiceField>
          <ChoiceField legend={t("language")} error={message(errors.locale)}>
            <div id="onb-locale" tabIndex={-1}>
              <ChipGroup
                label={t("language")}
                selectionMode="single"
                allowDeselect={false}
                options={languageOptions}
                value={[values.locale]}
                onValueChange={([v]) => set("locale", v === "ur" ? "ur" : "en")}
              />
            </div>
          </ChoiceField>
          <TermsCheckbox
            id="onb-terms"
            checked={termsAccepted}
            onCheckedChange={(checked) => {
              setTermsAccepted(checked);
              setErrors((e) => ({ ...e, termsAccepted: undefined, form: undefined }));
            }}
            error={message(errors.termsAccepted)}
          />
          {errors.form ? (
            <p role="alert" className="text-meta font-medium text-accent-text">
              {message(errors.form)}
            </p>
          ) : null}
        </>
      )}

      {/* Under 18 there is nothing to send: the page offers to delete the account right below. */}
      {under18 ? null : (
        <Button type="submit" size="lg" fullWidth loading={pending} data-testid="onboarding-submit">
          {t("submit")}
        </Button>
      )}
    </form>
  );
}
