"use client";

import { isolateName } from "@/app/p/[id]/_lib/person-name";
import { Button, Sheet, useToast } from "@mahol/ui";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { decideRequestAction } from "../actions";

/**
 * Approve and Decline for one pending request. When approving would confirm the last open place, the
 * host is asked first (capacity warning); everything else answers at once.
 */
export function RequestActions({
  memberId,
  name,
  canApprove,
  canDecline,
  lastSpot,
}: {
  memberId: string;
  /** Who it is, for the buttons' accessible names ("Approve Sana K."). */
  name: string;
  canApprove: boolean;
  canDecline: boolean;
  /** Approving this request fills the last open place. */
  lastSpot: boolean;
}) {
  const t = useTranslations("requests");
  const locale = useLocale();
  // Names are Latin even in Urdu text; isolate them so the full stop stays with the name (D-10).
  const who = isolateName(name, locale);
  const router = useRouter();
  const { toast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<"approve" | "decline" | null>(null);
  const [pending, startTransition] = useTransition();

  function decide(approve: boolean) {
    setBusy(approve ? "approve" : "decline");
    startTransition(async () => {
      try {
        const result = await decideRequestAction({ memberId, approve });
        if (result.status === "error") {
          toast({ title: result.message, tone: "error" });
        } else {
          toast({
            title: approve ? t("toast.approved", { name: who }) : t("toast.declined"),
            tone: "success",
          });
          router.refresh();
        }
      } catch {
        toast({ title: t("errors.generic"), tone: "error" });
      } finally {
        setBusy(null);
        setConfirming(false);
      }
    });
  }

  return (
    <div className="flex flex-wrap gap-2 sm:shrink-0">
      <Button
        loading={busy === "approve"}
        disabled={!canApprove || pending}
        aria-label={t("pending.approveLabel", { name: who })}
        onClick={() => (lastSpot ? setConfirming(true) : decide(true))}
      >
        {t("pending.approve")}
      </Button>
      <Button
        variant="secondary"
        loading={busy === "decline"}
        disabled={!canDecline || pending}
        aria-label={t("pending.declineLabel", { name: who })}
        onClick={() => decide(false)}
      >
        {t("pending.decline")}
      </Button>
      {/* Last-spot confirmation as a sheet (design.md 2.7.6 S7). */}
      <Sheet
        open={confirming}
        onOpenChange={(open) => {
          if (!pending) setConfirming(open);
        }}
        title={t("confirm.title")}
        description={t("confirm.description")}
        dismissible={!pending}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={pending}>
              {t("confirm.cancel")}
            </Button>
            <Button onClick={() => decide(true)} loading={busy === "approve"}>
              {t("confirm.approve")}
            </Button>
          </>
        }
      />
    </div>
  );
}
