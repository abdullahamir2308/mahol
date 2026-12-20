"use client";

import { ChoiceCards } from "@/app/(shell)/create/_components/fields";
import { TextareaField } from "@/app/(shell)/create/_components/fields";
import { REPORT_NOTE_MAX, type ReportAction } from "@mahol/core";
import { Button, Dialog, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FormError } from "../../_components/form-error";
import { moderateReportAction } from "../actions";

/** "Take action" on one open report: choose warn, hide, suspend, ban or dismiss, add a note, save. */
export function ReportActions({
  reportId,
  actions,
  offenderName,
}: {
  reportId: string;
  /** The actions that make sense for this kind of report (a message can be hidden, a person suspended). */
  actions: readonly ReportAction[];
  offenderName: string | null;
}) {
  const t = useTranslations("admin.reports");
  const tc = useTranslations("admin.common");
  const te = useTranslations("admin.errors");
  const { toast } = useToast();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<ReportAction | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function reset() {
    setAction(null);
    setNote("");
    setError(null);
  }

  function submit() {
    if (!action) {
      setError(te("invalid"));
      return;
    }
    setError(null);
    startTransition(async () => {
      let result;
      try {
        result = await moderateReportAction({ reportId, action, note });
      } catch {
        setError(te("network"));
        return;
      }
      if (result.ok) {
        toast({ title: t("done"), tone: "success" });
        setOpen(false);
        reset();
        router.refresh();
      } else {
        setError(te(result.code));
      }
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
      trigger={<Button variant="secondary">{t("act")}</Button>}
      title={t("dialogTitle")}
      description={offenderName ? t("offender", { name: offenderName }) : t("dialogDescription")}
      dismissible={!pending}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            {tc("cancel")}
          </Button>
          <Button onClick={submit} loading={pending} disabled={!action}>
            {t("submit")}
          </Button>
        </div>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <ChoiceCards
          name={`action-${reportId}`}
          legend={t("actionLegend")}
          value={action}
          onValueChange={setAction}
          options={actions.map((value) => ({
            value,
            label: t(`actions.${value}`),
            description: t(`actionHints.${value}`),
          }))}
        />
        <TextareaField
          label={tc("noteLabel")}
          hint={tc("noteHint")}
          optional
          value={note}
          maxLength={REPORT_NOTE_MAX}
          onChange={(event) => setNote(event.target.value)}
        />
        {error ? <FormError>{error}</FormError> : null}
      </form>
    </Dialog>
  );
}
