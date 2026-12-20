"use client";

import { cn, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FormError } from "../../_components/form-error";
import { toggleLiveAction } from "../actions";

/**
 * A switch for a city or a category: live (shown in the app) or hidden. A native checkbox with
 * role="switch", so keyboard and screen readers work; the state is also written as a word next to it.
 */
export function LiveToggle({
  kind,
  id,
  name,
  initial,
}: {
  kind: "city" | "category";
  id: string;
  name: string;
  initial: boolean;
}) {
  const t = useTranslations("admin.settings");
  const te = useTranslations("admin.errors");
  const { toast } = useToast();
  const router = useRouter();
  const [live, setLive] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function change(next: boolean) {
    setError(null);
    setLive(next);
    startTransition(async () => {
      let result;
      try {
        result = await toggleLiveAction({ kind, id, isLive: next });
      } catch {
        setLive(!next);
        setError(te("network"));
        return;
      }
      if (result.ok) {
        toast({ title: t("toggleDone"), tone: "success" });
        router.refresh();
      } else {
        setLive(!next);
        setError(te(result.code));
      }
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <label
        className="flex min-h-11 cursor-pointer items-center justify-between gap-3"
        data-testid={`live-${kind}-${id}`}
      >
        <span className="text-body break-words">{name}</span>
        <span className="flex shrink-0 items-center gap-3">
          <span className="text-meta text-muted" data-testid="live-state">
            {live ? t("live") : t("hidden")}
          </span>
          <span className="relative inline-flex">
            <input
              type="checkbox"
              role="switch"
              checked={live}
              disabled={pending}
              aria-label={live ? t("toggleOff", { name }) : t("toggleOn", { name })}
              onChange={(event) => change(event.target.checked)}
              className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
            />
            <span
              aria-hidden="true"
              className={cn(
                "flex h-7 w-12 items-center rounded-pill border border-muted px-0.5 transition-colors",
                "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent",
                "peer-disabled:opacity-50",
                live ? "justify-end bg-ink" : "justify-start bg-sand",
              )}
            >
              <span className="size-5 rounded-pill bg-surface shadow-sm ring-1 ring-ink/20" />
            </span>
          </span>
        </span>
      </label>
      {error ? <FormError>{error}</FormError> : null}
    </div>
  );
}
