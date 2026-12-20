"use client";

import {
  CHAT_REPORT_DETAILS_MAX,
  CHAT_REPORT_REASONS,
  chatLength,
  type ChatReportReason,
} from "@mahol/core";
import { Button, Sheet, useToast } from "@mahol/ui";
import { CircleCheck, EyeOff, Flag } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import type { ReportResult } from "../_lib/api";

export interface MessageSheetProps {
  /** The message the menu is about; the sheet is closed by the parent setting this to null. */
  messageId: string;
  /** Moderators and admins also get "Hide message". */
  canHide: boolean;
  onClose: () => void;
  onReport: (input: {
    messageId: string;
    reason: ChatReportReason;
    details?: string;
  }) => Promise<ReportResult>;
  onHide: (messageId: string) => Promise<boolean>;
}

type Step = "menu" | "report" | "done";

/**
 * The options for one message, in a bottom sheet (thumb zone): report it (a reason, optional details,
 * then a confirmation) and, for moderators, hide it. Loaded on first use, so the chat's first load
 * doesn't carry the dialog code. Report errors are explained in plain words.
 */
export default function MessageSheet({
  messageId,
  canHide,
  onClose,
  onReport,
  onHide,
}: MessageSheetProps) {
  const t = useTranslations("chat");
  const { toast } = useToast();
  const reasonId = useId();
  const [step, setStep] = useState<Step>("menu");
  const [reason, setReason] = useState<ChatReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const detailsTooLong = chatLength(details) > CHAT_REPORT_DETAILS_MAX;

  async function submitReport() {
    if (!reason || busy || detailsTooLong) return;
    setBusy(true);
    setError(null);
    const result = await onReport({
      messageId,
      reason,
      ...(details.trim() ? { details: details.trim() } : {}),
    });
    setBusy(false);
    if (result.ok) setStep("done");
    else setError(t(`report.errors.${result.failure}`));
  }

  async function hide() {
    if (busy) return;
    setBusy(true);
    const ok = await onHide(messageId);
    setBusy(false);
    if (ok) {
      toast({ title: t("hide.done"), tone: "success" });
      onClose();
    } else {
      toast({ title: t("hide.error"), tone: "error" });
    }
  }

  const title =
    step === "menu"
      ? t("actions.title")
      : step === "report"
        ? t("report.title")
        : t("report.doneTitle");

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      description={
        step === "report"
          ? t("report.description")
          : step === "done"
            ? t("report.doneBody")
            : undefined
      }
      dismissible={!busy}
    >
      {step === "menu" ? (
        <ul className="flex flex-col gap-2">
          <li>
            <button
              type="button"
              onClick={() => setStep("report")}
              className="flex min-h-14 w-full items-center gap-3 rounded-tile border border-line bg-surface px-4 text-start text-body font-medium text-ink hover:bg-sand"
            >
              <Flag aria-hidden="true" className="size-5 shrink-0" />
              {t("actions.report")}
            </button>
          </li>
          {canHide ? (
            <li>
              <button
                type="button"
                onClick={hide}
                disabled={busy}
                className="flex min-h-14 w-full items-center gap-3 rounded-tile border border-line bg-surface px-4 text-start hover:bg-sand disabled:opacity-60"
              >
                <EyeOff aria-hidden="true" className="size-5 shrink-0" />
                <span className="flex flex-col">
                  <span className="text-body font-medium text-ink">{t("actions.hide")}</span>
                  <span className="text-caption text-muted">{t("actions.hideHint")}</span>
                </span>
              </button>
            </li>
          ) : null}
        </ul>
      ) : step === "report" ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submitReport();
          }}
          className="flex flex-col gap-4"
        >
          <fieldset className="flex flex-col gap-2">
            <legend className="pb-1 text-meta font-semibold text-ink">
              {t("report.reasonLabel")}
            </legend>
            {CHAT_REPORT_REASONS.map((value) => (
              <label
                key={value}
                className="flex min-h-12 cursor-pointer items-center gap-3 rounded-tile border border-line bg-surface px-4 text-body text-ink has-[:checked]:border-2 has-[:checked]:border-ink has-[:checked]:bg-sand"
              >
                <input
                  type="radio"
                  name={reasonId}
                  value={value}
                  checked={reason === value}
                  onChange={() => setReason(value)}
                  className="size-5 shrink-0 accent-ink"
                />
                {t(`report.reasons.${value}`)}
              </label>
            ))}
          </fieldset>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${reasonId}-details`} className="text-meta font-semibold text-ink">
              {t("report.details")}
            </label>
            <textarea
              id={`${reasonId}-details`}
              rows={3}
              dir="auto"
              value={details}
              aria-describedby={`${reasonId}-details-hint`}
              aria-invalid={detailsTooLong || undefined}
              onChange={(event) => setDetails(event.target.value)}
              className="min-h-24 w-full resize-y rounded-input border border-muted bg-surface px-3 py-2.5 text-base text-ink aria-invalid:border-2 aria-invalid:border-accent-text"
            />
            <p id={`${reasonId}-details-hint`} className="text-caption text-muted">
              {t("report.detailsHint", { max: CHAT_REPORT_DETAILS_MAX })}
            </p>
          </div>
          {error ? (
            <p role="alert" className="text-meta font-medium text-accent-text">
              {error}
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
              {t("report.cancel")}
            </Button>
            <Button type="submit" loading={busy} disabled={!reason || detailsTooLong}>
              {busy ? t("report.sending") : t("report.submit")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col items-center gap-4 py-2 text-center">
          <CircleCheck aria-hidden="true" className="size-12 text-accent-text" strokeWidth={1.5} />
          <Button type="button" onClick={onClose} fullWidth>
            {t("report.done")}
          </Button>
        </div>
      )}
    </Sheet>
  );
}
