"use client";

import { Button, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { promoteWaitlistAction } from "../actions";

/** Fills free spots from the waitlist. Shown only when there are free spots and people waiting. */
export function PromoteButton({ planId, count }: { planId: string; count: number }) {
  const t = useTranslations("requests");
  const router = useRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();

  function promote() {
    startTransition(async () => {
      try {
        const result = await promoteWaitlistAction({ planId });
        if (result.status === "error") {
          toast({ title: result.message, tone: "error" });
          return;
        }
        toast({
          title:
            result.outcome === "promoted" && result.promoted > 0
              ? t("toast.promoted", { count: result.promoted })
              : t("toast.nobody"),
          tone: "success",
        });
        router.refresh();
      } catch {
        toast({ title: t("errors.generic"), tone: "error" });
      }
    });
  }

  return (
    <Button variant="secondary" loading={pending} onClick={promote}>
      {t("waitlist.promote", { count })}
    </Button>
  );
}
