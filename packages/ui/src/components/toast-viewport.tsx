"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Toast, type ToastTone } from "./toast";

export interface ToastItem {
  id: number;
  title: string;
  description?: string;
  tone?: ToastTone;
  action?: { label: string; onClick: () => void };
  /** ms before auto-dismiss. 0 = stays until dismissed. Defaults: 6000, but errors and toasts with an action stay. */
  duration?: number;
}

export const DEFAULT_TOAST_DURATION = 6000;

export function toastDuration(item: Pick<ToastItem, "duration" | "tone" | "action">): number {
  if (item.duration !== undefined) return item.duration;
  // Errors and anything with an action must not vanish on their own (WCAG 2.2.1 timing).
  return item.tone === "error" || item.action ? 0 : DEFAULT_TOAST_DURATION;
}

function ToastEntry({ item, onDismiss }: { item: ToastItem; onDismiss: (id: number) => void }) {
  const [paused, setPaused] = useState(false);
  const duration = toastDuration(item);

  // The timer pauses while the pointer or keyboard focus is on the toast, and restarts afterwards.
  useEffect(() => {
    if (!duration || paused) return;
    const timer = setTimeout(() => onDismiss(item.id), duration);
    return () => clearTimeout(timer);
  }, [duration, paused, item.id, onDismiss]);

  return (
    <div
      className="flex w-full justify-center"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onKeyDown={(e) => {
        if (e.key === "Escape") onDismiss(item.id);
      }}
    >
      <Toast
        title={item.title}
        description={item.description}
        tone={item.tone}
        action={
          item.action
            ? {
                label: item.action.label,
                onClick: () => {
                  item.action?.onClick();
                  onDismiss(item.id);
                },
              }
            : undefined
        }
        onDismiss={() => onDismiss(item.id)}
      />
    </div>
  );
}

/** Loaded lazily by ToastProvider the first time a toast is shown, so it costs nothing on first paint. */
export default function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: readonly ToastItem[];
  onDismiss: (id: number) => void;
}) {
  const t = useTranslations("ui.toast");
  return (
    <div
      role="region"
      aria-label={t("region")}
      className="pointer-events-none fixed inset-x-0 z-[60] flex flex-col items-center gap-2 px-4 [bottom:var(--mahol-toast-offset,1rem)]"
    >
      {toasts.map((item) => (
        <ToastEntry key={item.id} item={item} onDismiss={onDismiss} />
      ))}
    </div>
  );
}
