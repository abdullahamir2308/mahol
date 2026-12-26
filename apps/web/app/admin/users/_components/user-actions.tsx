"use client";

import type { ContactInfo } from "@/app/(auth)/account-status/_lib/contact";
import { ChoiceCards } from "@/app/(shell)/create/_components/fields";
import { TextareaField } from "@/app/(shell)/create/_components/textarea-field";
import { isolateName } from "@/app/p/[id]/_lib/person-name";
import {
  ACCOUNT_STATUSES,
  ASSIGNABLE_ROLES,
  REPORT_NOTE_MAX,
  type AccountStatusName,
  type AssignableRole,
} from "@mahol/core";
import { Button, Dialog, useToast } from "@mahol/ui";
import type { Locale } from "@mahol/i18n";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FormError } from "../../_components/form-error";
import { LinkedAccounts } from "../../_components/linked-accounts";
import { NoticePreview } from "../../_components/notice-preview";
import { setUserRoleAction, setUserStatusAction } from "../actions";

/** Change a person's status (suspend, ban, reinstate) and, for admins, their role. */
export function UserActions({
  userId,
  name,
  status,
  role,
  canChangeStatus,
  canChangeRole,
  contact,
}: {
  userId: string;
  name: string;
  status: AccountStatusName;
  role: string;
  canChangeStatus: boolean;
  canChangeRole: boolean;
  contact: ContactInfo;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {canChangeStatus ? (
        <StatusDialog userId={userId} name={name} current={status} contact={contact} />
      ) : null}
      {canChangeRole ? (
        <RoleDialog
          userId={userId}
          name={name}
          current={
            (ASSIGNABLE_ROLES as readonly string[]).includes(role) ? (role as AssignableRole) : null
          }
        />
      ) : null}
    </div>
  );
}

function StatusDialog({
  userId,
  name,
  current,
  contact,
}: {
  userId: string;
  name: string;
  current: AccountStatusName;
  contact: ContactInfo;
}) {
  const t = useTranslations("admin.users");
  const tc = useTranslations("admin.common");
  const ta = useTranslations("admin.statuses");
  const te = useTranslations("admin.errors");
  const { toast } = useToast();
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<AccountStatusName | null>(null);
  const [reason, setReason] = useState("");
  const [linkedIds, setLinkedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    if (!status) return;
    setError(null);
    startTransition(async () => {
      let result;
      try {
        result = await setUserStatusAction({
          userId,
          status,
          reason,
          ...(status === "banned" && linkedIds.length > 0 ? { linkedIds } : {}),
        });
      } catch {
        setError(te("network"));
        return;
      }
      if (result.ok) {
        toast({ title: t("statusDone"), tone: "success" });
        setOpen(false);
        setStatus(null);
        setReason("");
        setLinkedIds([]);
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
        if (!next) {
          setError(null);
          setStatus(null);
          setLinkedIds([]);
        }
      }}
      trigger={<Button variant="secondary">{t("changeStatus")}</Button>}
      title={t("statusTitle")}
      description={isolateName(name, locale)}
      dismissible={!pending}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            {tc("cancel")}
          </Button>
          <Button onClick={submit} loading={pending} disabled={!status || status === current}>
            {t("statusSubmit")}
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
        <p className="text-meta text-muted">{t("statusDescription")}</p>
        <ChoiceCards
          name={`status-${userId}`}
          legend={t("statusField")}
          value={status}
          onValueChange={setStatus}
          options={ACCOUNT_STATUSES.map((value) => ({
            value,
            label: ta(value),
            disabled: value === current,
          }))}
        />
        {status === "suspended" || status === "banned" ? (
          <div aria-live="polite">
            <NoticePreview
              action={status === "banned" ? "ban" : "suspend"}
              targetType="user"
              accountDeleted={false}
              planTitle={null}
              personName={name}
              contact={contact}
              linkedBan={null}
            />
          </div>
        ) : null}
        {status === "banned" ? (
          <LinkedAccounts userId={userId} selected={linkedIds} onChange={setLinkedIds} />
        ) : null}
        <TextareaField
          label={tc("reasonLabel")}
          hint={tc("noteHint")}
          optional
          value={reason}
          maxLength={REPORT_NOTE_MAX}
          onChange={(event) => setReason(event.target.value)}
        />
        {error ? <FormError>{error}</FormError> : null}
      </form>
    </Dialog>
  );
}

function RoleDialog({
  userId,
  name,
  current,
}: {
  userId: string;
  name: string;
  current: AssignableRole | null;
}) {
  const t = useTranslations("admin.users");
  const tc = useTranslations("admin.common");
  const tr = useTranslations("admin.roles");
  const te = useTranslations("admin.errors");
  const { toast } = useToast();
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<AssignableRole | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    if (!role) return;
    setError(null);
    startTransition(async () => {
      let result;
      try {
        result = await setUserRoleAction({ userId, role });
      } catch {
        setError(te("network"));
        return;
      }
      if (result.ok) {
        toast({ title: t("roleDone"), tone: "success" });
        setOpen(false);
        setRole(null);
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
        if (!next) {
          setError(null);
          setRole(null);
        }
      }}
      trigger={<Button variant="secondary">{t("changeRole")}</Button>}
      title={t("roleTitle")}
      description={isolateName(name, locale)}
      dismissible={!pending}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            {tc("cancel")}
          </Button>
          <Button onClick={submit} loading={pending} disabled={!role || role === current}>
            {t("roleSubmit")}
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
        <p className="text-meta text-muted">{t("roleDescription")}</p>
        <ChoiceCards
          name={`role-${userId}`}
          legend={t("roleField")}
          value={role}
          onValueChange={setRole}
          options={ASSIGNABLE_ROLES.map((value) => ({
            value,
            label: tr(value),
            disabled: value === current,
          }))}
        />
        {error ? <FormError>{error}</FormError> : null}
      </form>
    </Dialog>
  );
}
