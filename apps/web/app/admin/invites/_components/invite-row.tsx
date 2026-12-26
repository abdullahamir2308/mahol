"use client";

import { withBdiName } from "@/app/p/[id]/_lib/person-name";
import type { EmailInvite } from "@mahol/db";
import { Badge, Button, Dialog, useToast } from "@mahol/ui";
import { useFormatter, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Card } from "../../_components/card";
import { FormError } from "../../_components/form-error";
import { removeEmailInviteAction } from "../actions";

/** One invite: the partly hidden address, when, whether the person has joined, and "Remove". */
export function InviteRow({
  invite,
  invitedBy = null,
  onRemoved,
}: {
  invite: EmailInvite;
  invitedBy?: string | null;
  onRemoved?: () => void;
}) {
  const t = useTranslations("admin.invites.list");
  const tc = useTranslations("admin.common");
  const te = useTranslations("admin.errors");
  const format = useFormatter();
  const { toast } = useToast();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function remove() {
    setError(null);
    startTransition(async () => {
      let result;
      try {
        result = await removeEmailInviteAction({ inviteId: invite.id });
      } catch {
        setError(te("network"));
        return;
      }
      if (!result.ok) {
        setError(te(result.code));
        return;
      }
      toast({ title: t("removed"), tone: "success" });
      setOpen(false);
      onRemoved?.();
      router.refresh();
    });
  }

  const date = format.dateTime(new Date(invite.created_at), { dateStyle: "medium" });
  return (
    <Card data-testid="invite-row" data-invite-id={invite.id}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <bdi dir="ltr" className="text-body font-medium break-all">
              {invite.email_hint}
            </bdi>
            <Badge tone={invite.joined ? "outline" : "neutral"}>
              {invite.joined ? t("joined") : t("waiting")}
            </Badge>
          </div>
          <p className="text-meta text-muted">
            {invitedBy
              ? withBdiName((name) => t("addedBy", { date, name }), invitedBy)
              : t("added", { date })}
          </p>
          {invite.expires_at ? (
            <p className="text-meta text-muted" data-testid="invite-expires">
              {t("expires", {
                date: format.dateTime(new Date(invite.expires_at), { dateStyle: "medium" }),
              })}
            </p>
          ) : null}
        </div>
        <Dialog
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) setError(null);
          }}
          trigger={
            <Button variant="secondary" aria-label={t("removeNamed", { email: invite.email_hint })}>
              {t("remove")}
            </Button>
          }
          title={t("removeTitle")}
          description={invite.joined ? t("removeJoined") : t("removeWaiting")}
          dismissible={!pending}
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
                {tc("cancel")}
              </Button>
              <Button onClick={remove} loading={pending}>
                {t("removeSubmit")}
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-3">
            <bdi dir="ltr" className="text-body break-all">
              {invite.email_hint}
            </bdi>
            {error ? <FormError>{error}</FormError> : null}
          </div>
        </Dialog>
      </div>
    </Card>
  );
}
