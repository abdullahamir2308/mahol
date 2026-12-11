"use client";

import { Slot, Slottable } from "@radix-ui/react-slot";
import type { ButtonHTMLAttributes, MouseEvent, ReactNode, Ref } from "react";
import { buttonClassName, type ButtonSize, type ButtonVariant } from "./button-styles";
import { LoadingDots, LoadingText } from "./loading-dots";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows the six-dot loader, sets aria-busy and ignores clicks. The label stays visible. */
  loading?: boolean;
  fullWidth?: boolean;
  startIcon?: ReactNode;
  endIcon?: ReactNode;
  /** Render as the child element (e.g. next/link or <a>) while keeping the button styles. */
  asChild?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  fullWidth = false,
  startIcon,
  endIcon,
  asChild = false,
  className,
  children,
  onClick,
  type,
  disabled,
  ref,
  ...rest
}: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (loading) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };

  return (
    <Comp
      ref={ref}
      type={asChild ? undefined : (type ?? "button")}
      disabled={asChild ? undefined : disabled}
      aria-disabled={loading || (asChild && disabled) ? true : undefined}
      aria-busy={loading || undefined}
      data-loading={loading || undefined}
      onClick={handleClick}
      className={buttonClassName({ variant, size, fullWidth, className })}
      {...rest}
    >
      {loading ? <LoadingDots decorative size={size === "lg" ? 22 : 18} /> : startIcon}
      <Slottable>{children}</Slottable>
      {loading ? (
        <span className="sr-only">
          <LoadingText />
        </span>
      ) : (
        endIcon
      )}
    </Comp>
  );
}
