"use client";

import { CircleAlert, CircleCheck, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { cn } from "../lib/cn";

export type ToastTone = "default" | "success" | "error";

export interface ToastProps {
  title: string;
  description?: string;
  tone?: ToastTone;
  /** Optional single action, e.g. "Undo". */
  action?: { label: string; onClick: () => void };
  onDismiss?: () => void;
  className?: string;
}

const icons: Record<ToastTone, ReactNode> = {
  default: null,
  success: <CircleCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-accent" />,
  error: <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-accent" />,
};

/**
 * One toast. Ink fill with cream text (no shadow needed). Errors use role="alert" so they are announced
 * immediately; others use role="status". Tone is conveyed by an icon and the words, never colour alone.
 */
export function Toast({
  title,
  description,
  tone = "default",
  action,
  onDismiss,
  className,
}: ToastProps) {
  const t = useTranslations("ui");
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      data-tone={tone}
      className={cn(
        "pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-card bg-ink p-4 text-canvas animate-mahol-toast-in",
        className,
      )}
    >
      {icons[tone]}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-base font-bold break-words">{title}</p>
        {description ? <p className="text-sm break-words text-sand">{description}</p> : null}
        {action ? (
          <button
            type="button"
            onClick={action.onClick}
            className="mt-1 min-h-11 self-start text-start text-base font-bold text-canvas underline underline-offset-4"
          >
            {action.label}
          </button>
        ) : null}
      </div>
      {onDismiss ? (
        <button
          type="button"
          aria-label={t("dismiss")}
          onClick={onDismiss}
          className="-me-2 -mt-2 flex size-11 shrink-0 items-center justify-center rounded-pill text-canvas hover:bg-canvas/10"
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      ) : null}
    </div>
  );
}
