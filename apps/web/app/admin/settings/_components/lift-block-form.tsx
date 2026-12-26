"use client";

import { TextareaField } from "@/app/(shell)/create/_components/textarea-field";
import { LIFT_BLOCK_REASON_MAX } from "@mahol/core";
import { Button, Input, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useState, useTransition, type FormEvent } from "react";
import { FormError } from "../../_components/form-error";
import { liftEmailBlockAction, liftPhoneBlockAction } from "../actions";

/**
 * "Lift number block" and "Lift e-mail block" (admins only): type the number or address and why, and it can
 * join again. It lives only in this form: it is cleared after sending and never shown back, logged or put
 * in the audit log.
 */
export function LiftBlockForm({ kind, brand }: { kind: "phone" | "email"; brand: string }) {
  const t = useTranslations(`admin.settings.${kind}Block`);
  const te = useTranslations("admin.errors");
  const { toast } = useToast();
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<"value" | "reason" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notBlocked, setNotBlocked] = useState(false);
  const [pending, startTransition] = useTransition();

  function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setFieldError(null);
    setNotBlocked(false);
    startTransition(async () => {
      let result;
      try {
        result =
          kind === "phone"
            ? await liftPhoneBlockAction({ phone: value, reason })
            : await liftEmailBlockAction({ email: value, reason });
      } catch {
        setError(te("network"));
        return;
      }
      if (result.ok) {
        setValue("");
        setReason("");
        if (result.lifted) toast({ title: t("lifted"), tone: "success" });
        else setNotBlocked(true);
      } else {
        if (result.code === "invalid_phone" || result.code === "invalid_email")
          setFieldError("value");
        if (result.code === "reason_has_number" || result.code === "reason_has_contact")
          setFieldError("reason");
        setError(te(result.code));
      }
    });
  }

  return (
    <form
      onSubmit={submit}
      className="flex max-w-xl flex-col gap-4"
      noValidate
      data-testid={kind === "phone" ? "lift-block-form" : "lift-email-block-form"}
    >
      <p className="text-body text-muted">{t("intro", { brand })}</p>
      <Input
        name={kind}
        label={t("valueLabel")}
        hint={t("valueHint")}
        type={kind === "phone" ? "tel" : "email"}
        inputMode={kind === "phone" ? "tel" : "email"}
        dir="ltr"
        autoComplete="off"
        maxLength={kind === "phone" ? 24 : 254}
        value={value}
        error={fieldError === "value" && error ? error : undefined}
        onChange={(event) => setValue(event.target.value)}
      />
      <TextareaField
        label={t("reasonLabel")}
        hint={t("reasonHint")}
        optional
        value={reason}
        maxLength={LIFT_BLOCK_REASON_MAX}
        error={fieldError === "reason" && error ? error : undefined}
        onChange={(event) => setReason(event.target.value)}
      />
      {error && fieldError === null ? <FormError>{error}</FormError> : null}
      {notBlocked ? (
        <p
          role="status"
          className="text-meta"
          data-testid={kind === "phone" ? "lift-not-blocked" : "lift-email-not-blocked"}
        >
          {t("notBlocked")}
        </p>
      ) : null}
      <div>
        <Button type="submit" loading={pending} disabled={value.trim() === ""}>
          {t("submit")}
        </Button>
      </div>
    </form>
  );
}
