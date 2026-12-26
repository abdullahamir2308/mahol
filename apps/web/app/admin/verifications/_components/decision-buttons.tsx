"use client";

import { TextareaField } from "@/app/(shell)/create/_components/textarea-field";
import { REASON_MAX } from "@mahol/core";
import { Button, Dialog, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FormError } from "../../_components/form-error";
import { decideVerificationAction } from "../actions";

/** Approve (one tap) or reject (a reason is required, so the person knows what to fix). */
export function DecisionButtons({ verificationId }: { verificationId: string }) {
  const t = useTranslations("admin.verifications");
  const tc = useTranslations("admin.common");
  const te = useTranslations("admin.errors");
  const { toast } = useToast();
  const router = useRouter();
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function decide(approve: boolean) {
    setError(null);
    if (!approve && reason.trim() === "") {
      setReasonError(t("reasonRequired"));
      return;
    }
    setReasonError(null);
    startTransition(async () => {
      let result;
      try {
        result = await decideVerificationAction({ verificationId, approve, reason });
      } catch {
        setError(te("network"));
        return;
      }
      if (result.ok) {
        toast({ title: approve ? t("approved") : t("rejected"), tone: "success" });
        setRejectOpen(false);
        setReason("");
        router.refresh();
      } else {
        setError(te(result.code));
      }
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => decide(true)} loading={pending && !rejectOpen}>
          {t("approve")}
        </Button>
        <Dialog
          open={rejectOpen}
          onOpenChange={(next) => {
            setRejectOpen(next);
            if (!next) {
              setReasonError(null);
              setError(null);
            }
          }}
          trigger={<Button variant="secondary">{t("reject")}</Button>}
          title={t("rejectTitle")}
          description={t("rejectDescription")}
          dismissible={!pending}
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setRejectOpen(false)} disabled={pending}>
                {tc("cancel")}
              </Button>
              <Button variant="destructive" onClick={() => decide(false)} loading={pending}>
                {t("rejectSubmit")}
              </Button>
            </div>
          }
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              decide(false);
            }}
          >
            <TextareaField
              label={t("rejectReason")}
              hint={t("rejectReasonHint")}
              error={reasonError ?? undefined}
              required
              value={reason}
              maxLength={REASON_MAX}
              onChange={(event) => setReason(event.target.value)}
            />
            {error ? <FormError>{error}</FormError> : null}
          </form>
        </Dialog>
      </div>
      {error && !rejectOpen ? <FormError>{error}</FormError> : null}
    </div>
  );
}
