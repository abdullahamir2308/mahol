"use client";

import { matchesDeleteConfirmation } from "@mahol/core";
import { Button, Dialog, Input } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useState, useTransition, type FormEvent } from "react";
import { deleteAccountAction } from "../actions";

/**
 * S18 "Delete account" (W2.8): a confirmation dialog where the person types the word shown in their
 * language. The server action deletes the account, signs this device out and redirects to
 * /auth/account-deleted, which says it's done and makes this browser forget push and analytics.
 */
export function DeleteAccount() {
  const t = useTranslations("safety.data.delete");
  const word = t("word");
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const matches = matchesDeleteConfirmation(typed, [word]);

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (pending) return;
    if (!matches) {
      setError(t("mismatch", { word }));
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        // Resolves only with an error: on success the action redirects.
        const result = await deleteAccountAction({ confirmation: typed });
        if (result?.status === "error") setError(result.message);
      } catch {
        setError(t("errors.failed"));
      }
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        if (!next) {
          setTyped("");
          setError(null);
        }
      }}
      trigger={
        <Button variant="destructive" className="self-start" data-testid="delete-account">
          {t("open")}
        </Button>
      }
      title={t("title")}
      description={t("description")}
      dismissible={!pending}
      footer={
        <>
          <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
            {t("keep")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => submit()}
            loading={pending}
            disabled={!matches}
            data-testid="confirm-delete-account"
          >
            {t("confirm")}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} noValidate>
        <Input
          label={t("label", { word })}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            if (error) setError(null);
          }}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={64}
          disabled={pending}
          error={error ?? undefined}
          data-testid="delete-account-confirmation"
        />
      </form>
    </Dialog>
  );
}
