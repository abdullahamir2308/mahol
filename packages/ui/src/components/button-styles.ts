import { cn } from "../lib/cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "destructive";
export type ButtonSize = "md" | "lg" | "icon";

export const buttonVariants: Record<ButtonVariant, string> = {
  // Ink fill + cream text (design.md 2.2). Inverts automatically in the dark theme.
  primary: "bg-ink text-canvas hover:bg-ink/90 active:bg-ink/80",
  secondary: "border border-line bg-surface text-ink hover:bg-sand active:bg-sand",
  ghost: "text-ink hover:bg-sand active:bg-sand",
  // Darkened accent with cream text (about 4.9:1). Never white on the bright accent.
  destructive: "bg-accent-text text-canvas hover:bg-accent-text/90 active:bg-accent-text/80",
};

export const buttonSizes: Record<ButtonSize, string> = {
  md: "min-h-11 px-5 py-2 text-base",
  lg: "min-h-14 px-6 py-3 text-lg",
  // A square 44px target for an icon-only link or button (the icon must not share its width with padding).
  icon: "size-11 shrink-0 p-0",
};

// Labels may wrap (long Urdu or English text must never overflow a 360px screen).
export const buttonBase =
  "inline-flex max-w-full select-none items-center justify-center gap-2 rounded-pill text-center font-medium break-words " +
  "transition-colors disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-60";

/**
 * Class names for a link or element that should look like a Button, with no client JS:
 *   <Link href="/create" className={buttonClassName({ variant: "primary" })}>...</Link>
 */
export function buttonClassName(
  options: {
    variant?: ButtonVariant;
    size?: ButtonSize;
    fullWidth?: boolean;
    className?: string;
  } = {},
): string {
  const { variant = "primary", size = "md", fullWidth = false, className } = options;
  return cn(
    buttonBase,
    buttonVariants[variant],
    buttonSizes[size],
    fullWidth && "w-full",
    className,
  );
}
