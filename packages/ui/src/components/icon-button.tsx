"use client";

import type { ButtonHTMLAttributes, MouseEvent, ReactNode, Ref } from "react";
import { cn } from "../lib/cn";
import { buttonBase, buttonVariants, type ButtonVariant } from "./button-styles";
import { LoadingDots } from "./loading-dots";

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "aria-label" | "children"
> {
  /** Required: icon-only buttons need an accessible name (design.md 2.6). Use a catalog string. */
  label: string;
  /** The icon (24px stroke icon from lucide-react). It is hidden from assistive tech. */
  icon: ReactNode;
  variant?: ButtonVariant;
  loading?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/** Square 44px target (principle 4: thumb-first). */
export function IconButton({
  label,
  icon,
  variant = "ghost",
  loading = false,
  className,
  onClick,
  type,
  ref,
  ...rest
}: IconButtonProps) {
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (loading) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };
  return (
    <button
      ref={ref}
      type={type ?? "button"}
      aria-label={label}
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      onClick={handleClick}
      className={cn(buttonBase, buttonVariants[variant], "size-11 shrink-0 p-0", className)}
      {...rest}
    >
      {loading ? (
        <LoadingDots decorative size={20} />
      ) : (
        <span aria-hidden="true" className="inline-flex">
          {icon}
        </span>
      )}
    </button>
  );
}
