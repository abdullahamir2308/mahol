"use client";

import { useTranslations } from "next-intl";
import { Button } from "./button";
import { EmptyState } from "./empty-state";

/** Ready-made load failure with a retry button, using catalog strings (`ui.emptyState.*`). */
export function ErrorState({
  onRetry,
  title,
  description,
  className,
}: {
  onRetry?: () => void;
  title?: string;
  description?: string;
  className?: string;
}) {
  const t = useTranslations("ui.emptyState");
  return (
    <EmptyState
      tone="error"
      title={title ?? t("errorTitle")}
      description={description ?? t("errorDescription")}
      className={className}
      action={
        onRetry ? (
          <Button variant="secondary" onClick={onRetry}>
            {t("retry")}
          </Button>
        ) : undefined
      }
    />
  );
}
