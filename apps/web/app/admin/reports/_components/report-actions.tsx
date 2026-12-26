"use client";

import { ChoiceCards } from "@/app/(shell)/create/_components/fields";
import { TextareaField } from "@/app/(shell)/create/_components/textarea-field";
import type { ContactInfo } from "@/app/(auth)/account-status/_lib/contact";
import { isolateName } from "@/app/p/[id]/_lib/person-name";
import { actionsForReport, type EvidenceView } from "@/lib/admin/evidence";
import { REPORT_NOTE_MAX, type ReportAction, type ReportTargetType } from "@mahol/core";
import { Button, Dialog, useToast } from "@mahol/ui";
import type { Locale } from "@mahol/i18n";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FormError } from "../../_components/form-error";
import { LinkedAccounts } from "../../_components/linked-accounts";
import { NoticePreview } from "../../_components/notice-preview";
import { moderateReportAction, viewEvidenceAction } from "../actions";
import { EvidenceViewer } from "./evidence-viewer";

type EvidenceState =
  | { kind: "closed" }
  | { kind: "none" }
  | { kind: "failed" }
  | { kind: "open"; evidence: EvidenceView };

/**
 * "Take action" on one open report: choose warn, hide, suspend, ban or dismiss, see what the person will
 * be told, add a note, save. For a plan or a person, and when the reported thing is gone (the person
 * deleted their account, the plan or the message), there is also "Open kept copy": it shows the copy that was kept, saves that the
 * moderator opened it in the audit log, and narrows the actions to what still makes sense.
 */
export function ReportActions({
  reportId,
  targetType,
  offenderId,
  offenderName,
  planTitle,
  targetGone,
  copyKept,
  accountDeleted,
  contact,
  linkedBan,
}: {
  reportId: string;
  targetType: ReportTargetType;
  /** The person an account action hits; null when nobody is left. */
  offenderId: string | null;
  offenderName: string | null;
  /** The plan the report is about or was posted in, for `{plan}` in the notices. */
  planTitle: string | null;
  /** The original is gone. A copy of a plan or person exists either way, as it was when reported. */
  targetGone: boolean;
  /** That copy is still there: it is removed after 30 days at most, also while the report is open. */
  copyKept: boolean;
  /** Known from the report itself (the reported person is a soft-deleted account). */
  accountDeleted: boolean;
  contact: ContactInfo;
  /** `app_settings.ban_linked_accounts`; null when the viewer can't read it (a moderator). */
  linkedBan: boolean | null;
}) {
  const t = useTranslations("admin.reports");
  const tc = useTranslations("admin.common");
  const te = useTranslations("admin.errors");
  const { toast } = useToast();
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<ReportAction | null>(null);
  const [note, setNote] = useState("");
  const [linkedIds, setLinkedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [evidence, setEvidence] = useState<EvidenceState>({ kind: "closed" });
  const [loadingEvidence, startEvidence] = useTransition();

  const copy = evidence.kind === "open" ? evidence.evidence : null;
  const gone = accountDeleted || (copy?.accountDeleted ?? false);
  const copyExpected = targetGone || targetType !== "message";
  const copyRemoved = copyExpected && !copy && (!copyKept || evidence.kind === "none");
  const actions = actionsForReport(targetType, {
    // With the original and its copy gone, nothing says who or what it was: only "dismiss" is left.
    accountDeleted: gone || (targetGone && copyRemoved),
    // A deleted account can be banned only once its kept copy was opened and holds a number.
    canBan: copy?.canBan ?? false,
  });

  // A deleted account has its own rule: the setting "also ban the account that uses it now".
  const linkedTo = action === "ban" && !gone ? offenderId : null;

  function reset() {
    setAction(null);
    setNote("");
    setLinkedIds([]);
    setError(null);
  }

  function openEvidence() {
    setEvidence({ kind: "closed" });
    startEvidence(async () => {
      let result;
      try {
        result = await viewEvidenceAction({ reportId });
      } catch {
        setEvidence({ kind: "failed" });
        return;
      }
      if (!result.ok) setEvidence({ kind: "failed" });
      else
        setEvidence(
          result.evidence ? { kind: "open", evidence: result.evidence } : { kind: "none" },
        );
    });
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
        result = await moderateReportAction({
          reportId,
          action,
          note,
          ...(linkedTo && linkedIds.length > 0 ? { linked: { userId: linkedTo, linkedIds } } : {}),
        });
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
    <div className="flex flex-col gap-3">
      {copyRemoved ? (
        <p role="status" className="text-meta" data-testid="evidence-removed">
          {t(targetGone ? "evidence.removed" : "evidence.removedReported")}
        </p>
      ) : copyExpected && !copy ? (
        <div className="flex flex-col items-start gap-1">
          <Button
            variant="secondary"
            onClick={openEvidence}
            loading={loadingEvidence}
            data-testid="open-evidence"
          >
            {t("evidence.open")}
          </Button>
          <p className="text-meta text-muted">
            {t(targetGone ? "evidence.openHint" : "evidence.openHintReported")}
          </p>
          {evidence.kind === "failed" ? <FormError>{t("evidence.failed")}</FormError> : null}
        </div>
      ) : null}
      {copy ? <EvidenceViewer evidence={copy} /> : null}
      <div>
        <Dialog
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) reset();
          }}
          trigger={<Button variant="secondary">{t("act")}</Button>}
          title={t("dialogTitle")}
          description={
            offenderName
              ? t("offender", { name: isolateName(offenderName, locale) })
              : t("dialogDescription")
          }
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
            {targetGone && !copy && !copyRemoved ? (
              <p className="text-meta text-muted" data-testid="open-copy-first">
                {t("evidence.openFirst")}
              </p>
            ) : null}
            <div aria-live="polite">
              {action ? (
                <NoticePreview
                  action={action}
                  targetType={targetType}
                  accountDeleted={gone}
                  planTitle={planTitle ?? copy?.planTitle ?? null}
                  personName={offenderName ?? copy?.firstName ?? null}
                  contact={contact}
                  linkedBan={linkedBan}
                />
              ) : null}
            </div>
            {linkedTo ? (
              <LinkedAccounts userId={linkedTo} selected={linkedIds} onChange={setLinkedIds} />
            ) : null}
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
      </div>
    </div>
  );
}
