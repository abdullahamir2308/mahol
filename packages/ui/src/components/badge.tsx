import { BadgeCheck, Mars, Users, UsersRound, Venus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../lib/cn";

export type BadgeTone = "neutral" | "accent" | "outline";

const tones: Record<BadgeTone, string> = {
  neutral: "bg-sand text-ink",
  // accent-text on accent-tint (design.md 2.2). Never use the bright accent for small text.
  accent: "bg-accent-tint text-accent-text",
  outline: "border border-line bg-surface text-ink",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  /** 16px stroke icon. Audience and status badges always carry one so meaning is never colour-only. */
  icon?: ReactNode;
}

export function Badge({ tone = "neutral", icon, className, children, ...rest }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-pill px-2.5 py-1 text-sm font-medium",
        tones[tone],
        className,
      )}
      {...rest}
    >
      {icon ? (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {icon}
        </span>
      ) : null}
      <span className="truncate">{children}</span>
    </span>
  );
}

export type Audience = "open" | "women_only" | "men_only" | "family";

const audienceIcons: Record<Audience, ReactNode> = {
  open: <UsersRound className="size-4" />,
  women_only: <Venus className="size-4" />,
  men_only: <Mars className="size-4" />,
  family: <Users className="size-4" />,
};

/** "Women only" / "Men only" / "Family" / "Open to all": always an icon plus words, never colour alone. */
export function AudienceBadge({ audience, className }: { audience: Audience; className?: string }) {
  const t = useTranslations("ui.audience");
  return (
    <Badge
      tone="neutral"
      icon={audienceIcons[audience]}
      className={className}
      data-audience={audience}
    >
      {t(audience)}
    </Badge>
  );
}

/** Verified host badge (Phase 2 data, component ready now). */
export function VerifiedBadge({ className }: { className?: string }) {
  const t = useTranslations("ui");
  return (
    <Badge tone="accent" icon={<BadgeCheck className="size-4" />} className={className}>
      {t("verified")}
    </Badge>
  );
}
