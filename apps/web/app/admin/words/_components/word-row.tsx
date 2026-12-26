"use client";

import { Badge, Button, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FormError } from "../../_components/form-error";
import type { AdminActionResult } from "../../_lib/result";
import { removeFilterWordAction, setFilterWordActiveAction } from "../actions";

/** One word with "Switch off" (keeps it) and "Remove". A removed word can simply be added again. */
export function WordRow({ id, word, active }: { id: string; word: string; active: boolean }) {
  const t = useTranslations("admin.words.list");
  const te = useTranslations("admin.errors");
  const { toast } = useToast();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(action: () => Promise<AdminActionResult>, done: string) {
    setError(null);
    startTransition(async () => {
      let result;
      try {
        result = await action();
      } catch {
        setError(te("network"));
        return;
      }
      if (!result.ok) {
        setError(te(result.code));
        return;
      }
      toast({ title: done, tone: "success" });
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-1 py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <bdi className="text-body break-words">{word}</bdi>
          {active ? null : <Badge tone="outline">{t("off")}</Badge>}
        </span>
        <span className="flex gap-2">
          <Button
            variant="secondary"
            disabled={pending}
            aria-label={t(active ? "switchOffNamed" : "switchOnNamed", { word })}
            onClick={() =>
              run(
                () => setFilterWordActiveAction({ id, isActive: !active }),
                t(active ? "switchedOff" : "switchedOn"),
              )
            }
          >
            {t(active ? "switchOff" : "switchOn")}
          </Button>
          <Button
            variant="ghost"
            disabled={pending}
            aria-label={t("removeNamed", { word })}
            onClick={() => run(() => removeFilterWordAction({ id }), t("removed"))}
          >
            {t("remove")}
          </Button>
        </span>
      </div>
      {error ? <FormError>{error}</FormError> : null}
    </div>
  );
}
