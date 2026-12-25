"use client";

import { cn, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FormError } from "../../_components/form-error";
import { setBanLinkedAction } from "../actions";

/**
 * "Also ban the account that uses the number now": a switch (native checkbox with role="switch", like
 * the live toggles) for `app_settings.ban_linked_accounts`. On by default; admins only.
 */
export function LinkedBanToggle({ initial }: { initial: boolean }) {
  const t = useTranslations("admin.settings.linkedBan");
  const te = useTranslations("admin.errors");
  const { toast } = useToast();
  const router = useRouter();
  const [on, setOn] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function change(next: boolean) {
    setError(null);
    setOn(next);
    startTransition(async () => {
      let result;
      try {
        result = await setBanLinkedAction({ enabled: next });
      } catch {
        setOn(!next);
        setError(te("network"));
        return;
      }
      if (result.ok) {
        toast({ title: t("done"), tone: "success" });
        router.refresh();
      } else {
        setOn(!next);
        setError(te(result.code));
      }
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <label
        className="flex min-h-11 cursor-pointer items-center justify-between gap-3"
        data-testid="ban-linked-toggle"
      >
        <span className="text-body">{t("label")}</span>
        <span className="flex shrink-0 items-center gap-3">
          <span className="text-meta text-muted" data-testid="ban-linked-state">
            {on ? t("on") : t("off")}
          </span>
          <span className="relative inline-flex">
            <input
              type="checkbox"
              role="switch"
              checked={on}
              disabled={pending}
              aria-label={t("label")}
              onChange={(event) => change(event.target.checked)}
              className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
            />
            <span
              aria-hidden="true"
              className={cn(
                "flex h-7 w-12 items-center rounded-pill border border-muted px-0.5 transition-colors",
                "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent",
                "peer-disabled:opacity-50",
                on ? "justify-end bg-ink" : "justify-start bg-sand",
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
