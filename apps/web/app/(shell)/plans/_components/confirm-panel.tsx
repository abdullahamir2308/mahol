"use client";

import { isLateCancellation } from "@mahol/core";
import { Button, Dialog, useToast } from "@mahol/ui";
import { CalendarCheck, CircleCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { TextareaField } from "@/app/(shell)/create/_components/textarea-field";
import { confirmPlanAction } from "../[id]/after/actions";
import { leavePlanAction } from "../actions";

/** Every string, already translated on the server: the plan page ships no message catalog for this. */
export interface ConfirmLabels {
  title: string;
  description: string;
  yes: string;
  confirming: string;
  cant: string;
  confirmedTitle: string;
  confirmedDescription: string;
  toastConfirmed: string;
  cantTitle: string;
  cantDescription: string;
  lateWarning: string;
  reasonLabel: string;
  reasonHint: string;
  keep: string;
  confirmCant: string;
  toastCancelled: string;
  toastCancelledLate: string;
  genericError: string;
}

/**
 * "Are you still coming?" on the plan page, within 24 hours of the start. "Yes" confirms the spot
 * (`confirm_plan`). "Can't make it" cancels the membership with an optional reason through the same
 * action as "Leave plan", and warns first when it is a late cancellation (under 2 hours).
 */
export function ConfirmPanel({
  planId,
  startsAt,
  confirmed: initiallyConfirmed,
  labels,
}: {
  planId: string;
  startsAt: string;
  confirmed: boolean;
  labels: ConfirmLabels;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [confirmed, setConfirmed] = useState(initiallyConfirmed);
  const [open, setOpen] = useState(false);
  const [late, setLate] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirming, startConfirm] = useTransition();
  const [leaving, startLeave] = useTransition();

  function confirm() {
    setError(null);
    startConfirm(async () => {
      try {
        const result = await confirmPlanAction({ planId });
        if (result.status === "error") {
          setError(result.message);
          return;
        }
        setConfirmed(true);
        toast({ title: labels.toastConfirmed, tone: "success" });
        router.refresh();
      } catch {
        setError(labels.genericError);
      }
    });
  }

  function cantMakeIt() {
    setError(null);
    startLeave(async () => {
      try {
        const result = await leavePlanAction({ planId, reason: reason.trim() || null });
        if (result.status === "error") {
          setError(result.message);
          return;
        }
        setOpen(false);
        toast({ title: late ? labels.toastCancelledLate : labels.toastCancelled, tone: "success" });
        router.refresh();
      } catch {
        setError(labels.genericError);
      }
    });
  }

  const cantButton = (
    <Button
      variant={confirmed ? "ghost" : "secondary"}
      onClick={() => {
        // Evaluated when the dialog opens: a person can read this page for an hour before tapping.
        setLate(isLateCancellation(startsAt, Date.now()));
        setOpen(true);
      }}
      data-testid="cant-make-it"
    >
      {labels.cant}
    </Button>
  );

  return (
    <section
      aria-labelledby={`confirm-${planId}`}
      data-testid="confirm-panel"
      data-confirmed={confirmed || undefined}
      className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded-pill bg-sand text-ink"
        >
          {confirmed ? <CircleCheck className="size-5" /> : <CalendarCheck className="size-5" />}
        </span>
        <div className="flex min-w-0 flex-col gap-1" aria-live="polite">
          <h2 id={`confirm-${planId}`} className="text-body font-semibold text-ink">
            {confirmed ? labels.confirmedTitle : labels.title}
          </h2>
          <p className="text-meta text-muted">
            {confirmed ? labels.confirmedDescription : labels.description}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {confirmed ? null : (
          <Button onClick={confirm} loading={confirming} data-testid="confirm-coming">
            {confirming ? labels.confirming : labels.yes}
          </Button>
        )}
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (leaving) return;
            setOpen(next);
            if (!next) setError(null);
          }}
          trigger={cantButton}
          title={labels.cantTitle}
          description={
            late ? `${labels.cantDescription} ${labels.lateWarning}` : labels.cantDescription
          }
          dismissible={!leaving}
          footer={
            <>
              <Button variant="secondary" onClick={() => setOpen(false)} disabled={leaving}>
                {labels.keep}
              </Button>
              <Button
                variant="destructive"
                onClick={cantMakeIt}
                loading={leaving}
                data-testid="confirm-cant-make-it"
              >
                {labels.confirmCant}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            {late ? (
              <p
                role="note"
                data-testid="late-warning"
                className="rounded-tile bg-accent-tint p-3 text-meta font-medium text-accent-text"
              >
                {labels.lateWarning}
              </p>
            ) : null}
            <TextareaField
              label={labels.reasonLabel}
              hint={labels.reasonHint}
              optional
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        </Dialog>
      </div>
      {error ? (
        <p role="alert" className="text-meta font-medium text-accent-text">
          {error}
        </p>
      ) : null}
    </section>
  );
}
