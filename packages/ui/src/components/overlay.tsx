"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useDirection } from "@radix-ui/react-direction";
import { X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { IconButton } from "./icon-button";
import { SkeletonGroup, SkeletonText } from "./skeleton";

export interface OverlayProps {
  /** Controlled open state. Omit both `open` and `onOpenChange` to use `defaultOpen`. */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Element that opens the overlay (rendered as the trigger, e.g. a Button). */
  trigger?: ReactNode;
  /** Required: names the dialog for assistive tech. */
  title: string;
  description?: string;
  children?: ReactNode;
  /** Action row, usually Buttons. Sits at the bottom, inside the thumb zone. */
  footer?: ReactNode;
  /** Replaces the body with skeleton lines and sets aria-busy. */
  loading?: boolean;
  /** false: no close button, Escape or outside-click dismissal (e.g. while submitting). Default true. */
  dismissible?: boolean;
  className?: string;
}

const variants = {
  dialog:
    "fixed inset-0 z-50 m-auto flex h-fit max-h-[85dvh] w-[calc(100%-2rem)] max-w-md flex-col gap-4 overflow-y-auto " +
    "rounded-card border border-line bg-surface p-5 animate-mahol-dialog-in",
  // Slides up from the bottom on phones; pops over as a centred card from 1024px (design.md 2.7.7).
  sheet:
    "fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[85dvh] w-full max-w-xl flex-col gap-4 overflow-y-auto " +
    "rounded-t-sheet border border-b-0 border-line bg-surface px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-float animate-mahol-sheet-in " +
    "lg:inset-0 lg:m-auto lg:h-fit lg:max-w-md lg:rounded-card lg:border-b lg:p-6 lg:animate-mahol-pop-in",
} as const;

/** Shared implementation of Dialog (centred) and Sheet (bottom sheet). Radix Dialog gives focus trap, scroll lock, Escape and aria. */
export function Overlay({
  variant,
  open,
  defaultOpen,
  onOpenChange,
  trigger,
  title,
  description,
  children,
  footer,
  loading = false,
  dismissible = true,
  className,
}: OverlayProps & { variant: keyof typeof variants }) {
  const t = useTranslations("ui");
  const locale = useLocale();
  // The portal renders outside the app tree, so direction and language are re-applied explicitly.
  const dir = useDirection();

  return (
    <DialogPrimitive.Root open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      {trigger ? <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger> : null}
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-ink/40 animate-mahol-fade-in" />
        <DialogPrimitive.Content
          dir={dir}
          lang={locale}
          aria-busy={loading || undefined}
          // Without a description Radix would warn about a missing aria-describedby; opt out explicitly.
          {...(description ? {} : { "aria-describedby": undefined })}
          onEscapeKeyDown={dismissible ? undefined : (e) => e.preventDefault()}
          onInteractOutside={dismissible ? undefined : (e) => e.preventDefault()}
          onPointerDownOutside={dismissible ? undefined : (e) => e.preventDefault()}
          className={cn(variants[variant], "text-ink focus-visible:outline-none", className)}
          data-variant={variant}
        >
          {variant === "sheet" ? (
            <div
              aria-hidden="true"
              className="mx-auto h-1 w-10 shrink-0 rounded-pill bg-line lg:hidden"
            />
          ) : null}
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <DialogPrimitive.Title className="text-xl font-bold break-words text-ink">
                {title}
              </DialogPrimitive.Title>
              {description ? (
                <DialogPrimitive.Description className="text-base text-muted">
                  {description}
                </DialogPrimitive.Description>
              ) : null}
            </div>
            {dismissible ? (
              <DialogPrimitive.Close asChild>
                <IconButton
                  label={t("close")}
                  icon={<X className="size-5" />}
                  className="-me-2 -mt-1"
                />
              </DialogPrimitive.Close>
            ) : null}
          </div>
          {loading ? (
            <SkeletonGroup>
              <SkeletonText lines={3} />
            </SkeletonGroup>
          ) : children ? (
            <div className="min-w-0">{children}</div>
          ) : null}
          {footer ? (
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">{footer}</div>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
