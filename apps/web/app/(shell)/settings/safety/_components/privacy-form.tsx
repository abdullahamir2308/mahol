"use client";

import { PHOTO_VISIBILITY, type PhotoVisibility } from "@mahol/core";
import { cn, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { updatePrivacyAction } from "../actions";

/**
 * S14 "Who can see you". Each change saves at once (no Save button to forget); a failed save
 * reverts the control and says why. The toggle shows only for women.
 */
export function PrivacyForm({
  initial,
  canHide,
}: {
  initial: { hideFromMen: boolean; photoVisibility: PhotoVisibility };
  canHide: boolean;
}) {
  const t = useTranslations("safety.visibility");
  const { toast } = useToast();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function save(next: typeof value) {
    const previous = value;
    setValue(next);
    setError(null);
    startTransition(async () => {
      try {
        const result = await updatePrivacyAction(next);
        if (result.status === "error") {
          setValue(previous);
          setError(result.message);
          return;
        }
        toast({ title: t("saved"), tone: "success" });
      } catch {
        setValue(previous);
        setError(t("errors.generic"));
      }
    });
  }

  return (
    <div className="flex flex-col gap-6" aria-busy={pending || undefined}>
      {canHide ? (
        <div className="flex items-start gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span id="hide-from-men-label" className="text-body font-semibold text-ink">
              {t("hideFromMen")}
            </span>
            <span id="hide-from-men-hint" className="text-meta text-muted">
              {t("hideFromMenHint")}
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={value.hideFromMen}
            aria-labelledby="hide-from-men-label"
            aria-describedby="hide-from-men-hint"
            disabled={pending}
            onClick={() => save({ ...value, hideFromMen: !value.hideFromMen })}
            data-testid="hide-from-men"
            className={cn(
              "relative mt-1 inline-flex h-8 w-14 shrink-0 items-center rounded-pill border-2 transition-colors duration-150",
              "outline-offset-2 focus-visible:outline-2 focus-visible:outline-ink disabled:opacity-60",
              value.hideFromMen ? "border-ink bg-ink" : "border-muted bg-sand",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "inline-block size-6 rounded-pill bg-surface shadow-sm transition-transform duration-150 motion-reduce:transition-none",
                value.hideFromMen
                  ? "translate-x-6 rtl:-translate-x-6"
                  : "translate-x-0.5 rtl:-translate-x-0.5",
              )}
            />
          </button>
        </div>
      ) : null}

      <fieldset className="flex flex-col gap-2" aria-describedby="photo-hint">
        <legend className="text-body font-semibold text-ink">{t("photo")}</legend>
        <p id="photo-hint" className="mb-1 text-meta text-muted">
          {t("photoHint")}
        </p>
        <div className="grid grid-cols-2 gap-2">
          {PHOTO_VISIBILITY.map((option) => (
            <label
              key={option}
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-2 rounded-input border px-3 py-2 text-meta",
                "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink",
                value.photoVisibility === option
                  ? "border-ink bg-ink font-semibold text-canvas"
                  : "border-line bg-surface text-ink",
              )}
            >
              <input
                type="radio"
                name="photo-visibility"
                value={option}
                checked={value.photoVisibility === option}
                disabled={pending}
                onChange={() => save({ ...value, photoVisibility: option })}
                className="sr-only"
              />
              {t(`photoOptions.${option}`)}
            </label>
          ))}
        </div>
      </fieldset>

      {error ? (
        <p role="alert" className="text-sm font-medium text-accent-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
