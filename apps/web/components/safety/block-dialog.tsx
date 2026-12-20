"use client";

import { Button, Dialog } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { blockUserAction } from "./actions";

/**
 * "Block" with a confirmation (§2.5 flow 6, DECISIONS 2026-12-19 Blocks). Blocking is symmetric and
 * ends shared upcoming plans, so the dialog says so before it happens. Needs the `ui` and `safety`
 * namespaces (SafetyIntl). After a block the caller usually leaves the page (`onBlocked`).
 */
export default function BlockDialog({
  open,
  onOpenChange,
  userId,
  onBlocked,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string;
  /** Runs when the person closes the "Blocked" confirmation. */
  onBlocked?: () => void;
}) {
  const t = useTranslations("safety.block");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  function block() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await blockUserAction({ userId });
        if (result.status === "error") {
          setError(result.message);
          return;
        }
        setDone(true);
      } catch {
        setError(t("errors.generic"));
      }
    });
  }

  const close = (next: boolean) => {
    if (pending) return;
    onOpenChange(next);
    if (!next) {
      setError(null);
      if (done) onBlocked?.();
      setDone(false);
    }
  };

  if (done) {
    return (
      <Dialog
        open={open}
        onOpenChange={close}
        title={t("doneTitle")}
        description={t("doneBody")}
        footer={
          <Button fullWidth onClick={() => close(false)} data-testid="block-done">
            {t("done")}
          </Button>
        }
      />
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={t("title")}
      description={t("body")}
      dismissible={!pending}
      footer={
        <>
          <Button variant="secondary" onClick={() => close(false)} disabled={pending}>
            {t("cancel")}
          </Button>
          <Button variant="destructive" onClick={block} loading={pending}>
            {t("confirm")}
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
