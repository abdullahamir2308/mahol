"use client";

import { TextareaField } from "@/app/(shell)/create/_components/textarea-field";
import { reportError } from "@/lib/log-client";
import { type Gender, type ProfileLocale } from "@mahol/core";
import { CityField } from "@/components/cities/city-field";
import { Button, ChipGroup, Input, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { updateProfileAction } from "../actions";
import {
  profileEditSchema,
  profileErrorsFrom,
  type ProfileErrorCode,
  type ProfileErrors,
} from "../_lib/schema";

export interface ProfileFormValues {
  firstName: string;
  lastInitial: string;
  cityId: string;
  locale: ProfileLocale;
  bio: string;
}

/** S9 self edit. Gender is shown, not editable: it decides which plans a person can see, so it is locked once set. */
export function ProfileForm({
  initial,
  cityName: initialCityName,
  gender,
}: {
  initial: ProfileFormValues;
  /** Name of `initial.cityId` in the viewer's language. */
  cityName: string;
  gender: Gender;
}) {
  const t = useTranslations("profile");
  const tOnboarding = useTranslations("onboarding");
  const tOnboardingErrors = useTranslations("onboarding.errors");
  const tLocale = useTranslations("locale");
  const router = useRouter();
  const { toast } = useToast();
  const [values, setValues] = useState<ProfileFormValues>(initial);
  const [cityName, setCityName] = useState(initialCityName);
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [pending, startTransition] = useTransition();

  const message = (code: ProfileErrorCode | undefined): string | undefined => {
    if (!code) return undefined;
    return code === "bio_too_long" || code === "not_authenticated"
      ? t(`errors.${code}`)
      : tOnboardingErrors(code);
  };

  function set<K extends keyof ProfileFormValues>(key: K, value: ProfileFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined, form: undefined }));
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const parsed = profileEditSchema.safeParse(values);
    if (!parsed.success) {
      const found = profileErrorsFrom(parsed.error);
      setErrors(found);
      const first = Object.keys(found)[0];
      if (first) document.getElementById(`profile-${first}`)?.focus();
      return;
    }
    startTransition(async () => {
      try {
        const result = await updateProfileAction(values);
        if (result.status === "saved") {
          toast({ title: t("saved"), tone: "success" });
          // The language may have changed: re-render the page in it.
          router.refresh();
        } else if (result.status === "invalid") {
          setErrors(result.errors);
        } else {
          setErrors({ form: result.code });
        }
      } catch (error) {
        reportError(error);
        setErrors({ form: "save_failed" });
      }
    });
  }

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
      <h2 className="text-xl font-bold">{t("details")}</h2>
      <Input
        id="profile-firstName"
        name="firstName"
        label={tOnboarding("firstName")}
        autoComplete="given-name"
        value={values.firstName}
        onChange={(e) => set("firstName", e.target.value)}
        error={message(errors.firstName)}
        required
      />
      <Input
        id="profile-lastInitial"
        name="lastInitial"
        label={tOnboarding("lastInitial")}
        hint={tOnboarding("lastInitialHint")}
        autoComplete="off"
        maxLength={2}
        value={values.lastInitial}
        onChange={(e) => set("lastInitial", e.target.value)}
        error={message(errors.lastInitial)}
        required
      />
      <CityField
        id="profile-cityId"
        label={tOnboarding("city")}
        placeholder={tOnboarding("cityPlaceholder")}
        value={values.cityId}
        valueName={cityName}
        onChange={(cityId, name) => {
          set("cityId", cityId);
          setCityName(name);
        }}
        error={message(errors.cityId)}
        allowRequest
      />
      <div className="flex flex-col gap-2">
        <p className="text-base font-medium text-ink">{tOnboarding("language")}</p>
        <div id="profile-locale" tabIndex={-1} className="outline-none">
          <ChipGroup
            label={tOnboarding("language")}
            selectionMode="single"
            allowDeselect={false}
            options={(["en", "ur"] as const).map((l) => ({ value: l, label: tLocale(l) }))}
            value={[values.locale]}
            onValueChange={([v]) => set("locale", v === "ur" ? "ur" : "en")}
          />
        </div>
        {errors.locale ? (
          <p role="alert" className="text-sm font-medium text-accent-text">
            {message(errors.locale)}
          </p>
        ) : null}
      </div>
      <TextareaField
        id="profile-bio"
        name="bio"
        label={t("bio")}
        hint={t("bioHint")}
        optional
        rows={4}
        value={values.bio}
        onChange={(e) => set("bio", e.target.value)}
        error={message(errors.bio)}
      />
      <div className="flex flex-col gap-1" data-testid="gender-locked">
        <p className="text-base font-medium text-ink">{tOnboarding("gender")}</p>
        <p className="text-base text-ink">{tOnboarding(gender)}</p>
        <p className="text-sm text-muted">{tOnboarding("genderLocked")}</p>
      </div>
      {errors.form ? (
        <p role="alert" className="text-sm font-medium text-accent-text">
          {message(errors.form)}
        </p>
      ) : null}
      <Button type="submit" size="lg" fullWidth loading={pending}>
        {t("save")}
      </Button>
    </form>
  );
}
