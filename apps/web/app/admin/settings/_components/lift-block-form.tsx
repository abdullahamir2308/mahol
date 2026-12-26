"use client";

import { TextareaField } from "@/app/(shell)/create/_components/fields";
import { LIFT_BLOCK_REASON_MAX } from "@mahol/core";
import { Button, Input, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useState, useTransition, type FormEvent } from "react";
import { FormError } from "../../_components/form-error";
import { liftPhoneBlockAction } from "../actions";

/**
 * "Lift number block" (admins only): type the number and why, and it can join again. The number lives
 * only in this form: it is cleared after sending and never shown back, logged or put in the audit log.
 */
export function LiftBlockForm({ brand }: { brand: string }) {
  const t = useTranslations("admin.settings.phoneBlock");
  const te = useTranslations("admin.errors");
  const { toast } = useToast();
  const [phone, setPhone] = useState("");
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<"phone" | "reason" | null>(null);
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
        result = await liftPhoneBlockAction({ phone, reason });
      } catch {
        setError(te("network"));
        return;
      }
      if (result.ok) {
        setPhone("");
        setReason("");
        if (result.lifted) toast({ title: t("lifted"), tone: "success" });
        else setNotBlocked(true);
      } else {
        if (result.code === "invalid_phone") setFieldError("phone");
        if (result.code === "reason_has_number") setFieldError("reason");
        setError(te(result.code));
      }
    });
  }

  return (
    <form
      onSubmit={submit}
      className="flex max-w-xl flex-col gap-4"
      noValidate
      data-testid="lift-block-form"
    >
      <p className="text-body text-muted">{t("intro", { brand })}</p>
      <Input
        name="phone"
        label={t("phoneLabel")}
        hint={t("phoneHint")}
        type="tel"
        inputMode="tel"
        dir="ltr"
        autoComplete="off"
        maxLength={24}
        value={phone}
        error={fieldError === "phone" && error ? error : undefined}
        onChange={(event) => setPhone(event.target.value)}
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
        <p role="status" className="text-meta" data-testid="lift-not-blocked">
          {t("notBlocked")}
        </p>
      ) : null}
      <div>
        <Button type="submit" loading={pending} disabled={phone.trim() === ""}>
          {t("submit")}
        </Button>
      </div>
    </form>
  );
}
