"use client";

import {
  SIGNUP_LIMITS,
  signupLimitsFromForm,
  signupLimitsInputSchema,
  type SignupLimitName,
  type SignupLimits,
} from "@mahol/core";
import { Button, Input, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { FormError } from "../../_components/form-error";
import { saveSignupLimitsAction } from "../actions";

/** How many new Google and e-mail accounts an hour: in total, by e-mail, and from one connection. */
export function SignupLimitsForm({ initial }: { initial: SignupLimits }) {
  const t = useTranslations("admin.settings.signupLimits");
  const te = useTranslations("admin.errors");
  const { toast } = useToast();
  const router = useRouter();
  const [values, setValues] = useState<Record<SignupLimitName, string>>({
    total: String(initial.total),
    email: String(initial.email),
    connection: String(initial.connection),
  });
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
  const [notLower, setNotLower] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setInvalid(new Set());
    setNotLower(false);
    const limits = signupLimitsFromForm(values);
    const parsed = signupLimitsInputSchema.safeParse(limits);
    if (!parsed.success) {
      if (parsed.error.issues.some((issue) => issue.message === "email_limit_not_lower"))
        setNotLower(true);
      else setInvalid(new Set(parsed.error.issues.map((issue) => String(issue.path[0]))));
      return;
    }
    startTransition(async () => {
      let result;
      try {
        result = await saveSignupLimitsAction(limits);
      } catch {
        setError(te("network"));
        return;
      }
      if (result.ok) {
        toast({ title: t("done"), tone: "success" });
        router.refresh();
      } else if (result.code === "email_limit_not_lower") setNotLower(true);
      else setError(te(result.code));
    });
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-4"
      noValidate
      data-testid="signup-limits-form"
    >
      <p className="text-body text-muted">{t("intro")}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {SIGNUP_LIMITS.map(({ name, min, max }) => (
          <Input
            key={name}
            name={name}
            label={t(`names.${name}`)}
            hint={t(`hints.${name}`)}
            error={
              name === "email" && notLower
                ? te("email_limit_not_lower")
                : invalid.has(name)
                  ? t("invalid", { min, max })
                  : undefined
            }
            inputMode="numeric"
            maxLength={5}
            autoComplete="off"
            value={values[name]}
            onChange={(event) => setValues((v) => ({ ...v, [name]: event.target.value }))}
          />
        ))}
      </div>
      {error ? <FormError>{error}</FormError> : null}
      <div>
        <Button type="submit" loading={pending}>
          {t("save")}
        </Button>
      </div>
    </form>
  );
}
