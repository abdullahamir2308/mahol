"use client";

import type { EmailInvite } from "@mahol/db";
import { Button, Input } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useState, useTransition, type FormEvent } from "react";
import { FormError } from "../../_components/form-error";
import { findEmailInviteAction } from "../actions";
import { InviteRow } from "./invite-row";

/** Is this address invited? The list hides addresses, so an exact one is looked up here. */
export function FindInvite() {
  const t = useTranslations("admin.invites.find");
  const te = useTranslations("admin.errors");
  const [email, setEmail] = useState("");
  const [found, setFound] = useState<EmailInvite | "none" | null>(null);
  const [error, setError] = useState<{ text: string; field: boolean } | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setFound(null);
    startTransition(async () => {
      try {
        const result = await findEmailInviteAction({ email });
        if (result.ok) setFound(result.invite ?? "none");
        else setError({ text: te(result.code), field: result.code === "invalid_email" });
      } catch {
        setError({ text: te("network"), field: false });
      }
    });
  }

  return (
    <div className="flex flex-col gap-4" data-testid="find-invite">
      <form
        onSubmit={submit}
        noValidate
        role="search"
        className="flex max-w-xl flex-col gap-3 sm:flex-row sm:items-end"
      >
        <Input
          name="find-email"
          label={t("label")}
          type="email"
          inputMode="email"
          dir="ltr"
          autoComplete="off"
          maxLength={254}
          value={email}
          error={error?.field ? error.text : undefined}
          onChange={(event) => setEmail(event.target.value)}
          className="sm:flex-1"
        />
        <Button type="submit" variant="secondary" loading={pending} disabled={email.trim() === ""}>
          {t("submit")}
        </Button>
      </form>
      {error && !error.field ? <FormError>{error.text}</FormError> : null}
      {found === "none" ? (
        <p role="status" className="text-body">
          {t("none")}
        </p>
      ) : found ? (
        <InviteRow invite={found} onRemoved={() => setFound(null)} />
      ) : null}
    </div>
  );
}
