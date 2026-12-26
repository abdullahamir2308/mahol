"use client";

import { REPORT_DETAILS_MAX, REPORT_REASONS_BY_TARGET, type ReportReasonCode } from "@mahol/core";
import { Button, cn, Sheet } from "@mahol/ui";
import { CircleCheck, Phone } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { TextareaField } from "@/app/(shell)/create/_components/textarea-field";
import { reportContentAction, type ReportResult } from "./actions";
import type { SafetyTarget } from "./types";

type Done = Extract<ReportResult, { status: "ok" }>;

/**
 * The report sheet (§2.5 flow 6): reason -> optional details -> send -> confirmation with the
 * emergency numbers. Needs the `ui` and `safety` catalog namespaces (see SafetyIntl). Loaded on
 * demand by ReportButton / SafetyMenu; W2.3 reuses it for chat messages (`target.type = "message"`).
 */
export default function ReportDialog({
  open,
  onOpenChange,
  target,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: SafetyTarget;
  /** Called after a successful report (e.g. to refresh a page when the person was also blocked). */
  onDone?: (result: Done) => void;
}) {
  const t = useTranslations("safety.report");
  const groupId = useId();
  const [reason, setReason] = useState<ReportReasonCode | null>(null);
  const [details, setDetails] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [pending, startTransition] = useTransition();
  const reasons = REPORT_REASONS_BY_TARGET[target.type];

  function reset() {
    setReason(null);
    setDetails("");
    setAlsoBlock(false);
    setError(null);
    setDone(null);
  }

  function send() {
    if (!reason) {
      setError(t("errors.invalid_reason"));
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        const result = await reportContentAction({
          targetType: target.type,
          targetId: target.id,
          reason,
          details: details.trim() || null,
          alsoBlock: target.type === "user" && alsoBlock,
        });
        if (result.status === "error") {
          setError(result.message);
          return;
        }
        setDone(result);
        onDone?.(result);
      } catch {
        setError(t("errors.generic"));
      }
    });
  }

  const close = (next: boolean) => {
    if (pending) return;
    onOpenChange(next);
    if (!next) reset();
  };

  if (done) {
    return (
      <Sheet
        open={open}
        onOpenChange={close}
        title={done.existing ? t("alreadyTitle") : t("doneTitle")}
        footer={
          <Button fullWidth onClick={() => close(false)}>
            {t("close")}
          </Button>
        }
      >
        <div className="flex flex-col gap-4" data-testid="report-done">
          <p className="flex items-start gap-3 text-body text-ink">
            <CircleCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
            <span>{done.existing ? t("alreadyBody") : t("doneBody")}</span>
          </p>
          {done.blocked ? <p className="text-body text-muted">{t("blockedToo")}</p> : null}
          <p className="flex items-start gap-3 rounded-tile bg-sand p-3 text-meta text-ink">
            <Phone aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>{t("emergency")}</span>
          </p>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet
      open={open}
      onOpenChange={close}
      title={t(`title.${target.type}`)}
      description={t("intro")}
      dismissible={!pending}
      footer={
        <>
          <Button variant="secondary" onClick={() => close(false)} disabled={pending}>
            {t("cancel")}
          </Button>
          <Button variant="destructive" onClick={send} loading={pending}>
            {t("submit")}
          </Button>
        </>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <fieldset
          className="flex flex-col gap-2"
          aria-describedby={error ? `${groupId}-err` : undefined}
        >
          <legend className="mb-2 text-body font-semibold text-ink">{t("reasonLabel")}</legend>
          {reasons.map((code) => (
            <label
              key={code}
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-3 rounded-input border px-3 py-2 text-body",
                "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink",
                reason === code ? "border-ink bg-canvas font-medium" : "border-line bg-surface",
              )}
            >
              <input
                type="radio"
                name={`${groupId}-reason`}
                value={code}
                checked={reason === code}
                onChange={() => {
                  setReason(code);
                  setError(null);
                }}
                className="size-4 accent-ink"
              />
              {t(`reasons.${code}`)}
            </label>
          ))}
        </fieldset>
        <TextareaField
          label={t("detailsLabel")}
          hint={t("detailsHint")}
          optional
          rows={3}
          maxLength={REPORT_DETAILS_MAX}
          value={details}
          onChange={(event) => setDetails(event.target.value)}
        />
        {target.type === "user" ? (
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-body text-ink">
            <input
              type="checkbox"
              checked={alsoBlock}
              onChange={(event) => setAlsoBlock(event.target.checked)}
              className="size-5 accent-ink"
            />
            {t("alsoBlock")}
          </label>
        ) : null}
        {error ? (
          <p id={`${groupId}-err`} role="alert" className="text-sm font-medium text-accent-text">
            {error}
          </p>
        ) : null}
      </form>
    </Sheet>
  );
}
