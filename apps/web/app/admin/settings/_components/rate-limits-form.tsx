"use client";

import { RATE_LIMITS, rateLimitPatchFromForm, type RateLimitName } from "@mahol/core";
import { Button, Input, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { FormError } from "../../_components/form-error";
import { saveRateLimitsAction } from "../actions";

/** Overrides of the built-in rate limits. An empty field means "use the default". */
export function RateLimitsForm({ initial }: { initial: Record<RateLimitName, string> }) {
  const t = useTranslations("admin.settings.rateLimits");
  const te = useTranslations("admin.errors");
  const { toast } = useToast();
  const router = useRouter();
  const [values, setValues] = useState(initial);
  // What is saved now: only fields that differ from it are sent.
  const [saved, setSaved] = useState(initial);
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setInvalid(new Set());
    const { patch, invalid: bad } = rateLimitPatchFromForm(saved, values);
    if (bad.length > 0) {
      setInvalid(new Set(bad));
      setError(te("invalid"));
      return;
    }
    if (Object.keys(patch).length === 0) {
      setError(t("nothingChanged"));
      return;
    }
    startTransition(async () => {
      let result;
      try {
        result = await saveRateLimitsAction(patch);
      } catch {
        setError(te("network"));
        return;
      }
      if (result.ok) {
        setSaved(values);
        toast({ title: t("done"), tone: "success" });
        router.refresh();
      } else {
        if (result.code === "invalid" && result.fields) setInvalid(new Set(result.fields));
        setError(te(result.code));
      }
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <p className="text-body text-muted">{t("intro")}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {RATE_LIMITS.map((limit) => (
          <Input
            key={limit.name}
            name={limit.name}
            label={t(`names.${limit.name}`)}
            hint={t("fieldHint", {
              limit: limit.defaultLimit,
              window: t(`windows.${limit.window}`),
              max: limit.max,
            })}
            error={invalid.has(limit.name) ? t("invalid", { max: limit.max }) : undefined}
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={7}
            autoComplete="off"
            placeholder={String(limit.defaultLimit)}
            value={values[limit.name]}
            onChange={(event) => setValues((v) => ({ ...v, [limit.name]: event.target.value }))}
          />
        ))}
      </div>
      <p className="text-meta text-muted">{t("planCreateNote")}</p>
      {error ? <FormError>{error}</FormError> : null}
      <div>
        <Button type="submit" loading={pending}>
          {t("save")}
        </Button>
      </div>
    </form>
  );
}
