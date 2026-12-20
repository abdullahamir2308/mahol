"use client";

import { Button, Dialog, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { leaveCrewAction } from "../actions";

/** "Leave crew" with a confirmation. Goes back to the crews list afterwards. */
export function LeaveCrewButton({ crewId }: { crewId: string }) {
  const t = useTranslations("crews");
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function leave() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await leaveCrewAction({ crewId });
        if (result.status === "error") {
          setError(result.message);
          return;
        }
        setOpen(false);
        toast({ title: t("page.leaveDone"), tone: "success" });
        router.push("/crews");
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
        <Button variant="ghost" data-testid="leave-crew">
          {t("page.leave")}
        </Button>
      }
      title={t("page.leaveTitle")}
      description={t("page.leaveDescription")}
      dismissible={!pending}
      footer={
        <>
          <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
            {t("page.leaveKeep")}
          </Button>
          <Button
            variant="destructive"
            onClick={leave}
            loading={pending}
            data-testid="confirm-leave-crew"
          >
            {t("page.leave")}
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
