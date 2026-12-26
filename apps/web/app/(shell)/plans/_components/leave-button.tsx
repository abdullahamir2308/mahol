"use client";

import { Button, Dialog, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { leavePlanAction } from "../actions";
import { TextareaField } from "@/app/(shell)/create/_components/textarea-field";

/** "Leave plan" with a confirmation and an optional reason the host can read. */
export function LeaveButton({
  planId,
  title,
  late,
}: {
  planId: string;
  title: string;
  late: boolean;
}) {
  const t = useTranslations("myPlans.leave");
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function leave() {
    startTransition(async () => {
      try {
        const result = await leavePlanAction({ planId, reason: reason.trim() || null });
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
      description={late ? `${t("description")} ${t("lateNote")}` : t("description")}
      dismissible={!pending}
      footer={
        <>
          <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
            {t("keep")}
          </Button>
          <Button variant="destructive" onClick={leave} loading={pending}>
            {t("confirm")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <TextareaField
          label={t("reasonLabel")}
          hint={t("reasonHint")}
          optional
          rows={2}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        {error ? (
          <p role="alert" className="text-sm font-medium text-accent-text">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
