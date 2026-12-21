"use client";

import { cleanUpPushBeforeSignOut } from "@/app/(auth)/_components/sign-out-button";
import { resetAnalytics } from "@/lib/analytics";
import { matchesDeleteConfirmation } from "@mahol/core";
import { Button, buttonClassName, Dialog, Input } from "@mahol/ui";
import { CircleCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition, type FormEvent } from "react";
import { deleteAccountAction } from "../actions";

/**
 * S18 "Delete account" (W2.8): a confirmation dialog where the person types the word shown in their
 * language. The server action deletes the account and signs this device out; afterwards this browser
 * forgets its push subscription and analytics identity, and the page says it's done.
 */
export function DeleteAccount() {
  const t = useTranslations("safety.data.delete");
  const word = t("word");
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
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
        const result = await deleteAccountAction({ confirmation: typed });
        if (result.status === "error") {
          setError(result.message);
          return;
        }
        resetAnalytics();
        // Server rows are already gone; this unsubscribes the browser itself (best effort, bounded).
        await cleanUpPushBeforeSignOut();
        setOpen(false);
        setDone(true);
      } catch {
        setError(t("errors.failed"));
      }
    });
  }

  if (done) {
    return (
      <div
        role="status"
        data-testid="account-deleted"
        className="flex flex-col items-start gap-3 rounded-input bg-sand p-4"
      >
        <span className="flex items-center gap-2 text-heading">
          <CircleCheck aria-hidden="true" className="size-5 shrink-0 text-accent-text" />
          {t("done.title")}
        </span>
        <p className="text-body text-muted">{t("done.description")}</p>
        {/* A full page load: nothing of the signed-in app stays in memory. */}
        <a href="/" className={buttonClassName({ variant: "secondary" })}>
          {t("done.home")}
        </a>
      </div>
    );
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
