"use client";

import { Button, Dialog, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteDraftAction } from "../actions";

/** "Delete draft" with a confirmation: a draft is only the host's own work, but it cannot be brought back. */
export function DeleteDraftButton({ planId, title }: { planId: string; title: string }) {
  const t = useTranslations("myPlans.deleteDraft");
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function remove() {
    startTransition(async () => {
      try {
        const result = await deleteDraftAction({ planId });
        if (result.status === "error") {
          setError(result.message);
          return;
        }
        setOpen(false);
        toast({ title: t("done"), tone: "success" });
        router.refresh();
      } catch {
        setError(t("errors.generic"));
      }
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        if (!next) setError(null);
      }}
      trigger={
        <Button variant="ghost" aria-label={`${t("button")}: ${title}`}>
          {t("button")}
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
          <Button variant="destructive" onClick={remove} loading={pending}>
            {t("confirm")}
          </Button>
        </>
      }
    >
      {error ? (
        <p role="alert" className="text-sm font-medium text-accent-text">
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}
