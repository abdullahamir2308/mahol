import { useFormatter, useTranslations } from "next-intl";
import { cn } from "../lib/cn";
import { initialOf } from "../lib/initials";

export interface AvatarPerson {
  id: string;
  /** First name (plus initial). Never a full name: privacy rules show first names only. */
  name: string;
  /** Optional. Photos can be hidden from men, so the initial is always the safe fallback. */
  photoUrl?: string | null;
}

const sizes = {
  sm: "size-7 text-xs",
  md: "size-9 text-sm",
  lg: "size-16 text-2xl",
  xl: "size-24 text-display",
} as const;

export interface AvatarProps {
  person: Pick<AvatarPerson, "name" | "photoUrl">;
  size?: keyof typeof sizes;
  className?: string;
}

/** Circle with a photo or the person's initial. Decorative: put the name in text or in an aria-label nearby. */
export function Avatar({ person, size = "md", className }: AvatarProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-pill bg-sand font-medium text-ink ring-2 ring-surface",
        sizes[size],
        className,
      )}
    >
      {/* The initial always sits underneath, so a missing or broken photo still shows who it is. */}
      {initialOf(person.name)}
      {person.photoUrl ? (
        <img
          src={person.photoUrl}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
    </span>
  );
}

export interface AvatarStackProps {
  people: readonly AvatarPerson[];
  /** Total going, when more than `people` are known (e.g. only the first few were loaded). */
  total?: number;
  /** Avatars shown before the "+N" chip. Default 4. */
  max?: number;
  size?: keyof typeof sizes;
  className?: string;
}

/**
 * Overlapping avatars with a "+N" overflow chip. Announced once as a whole ("3 people going: Maryam, Ali, Sana").
 * Initials stand in when there is no photo.
 */
export function AvatarStack({ people, total, max = 4, size = "md", className }: AvatarStackProps) {
  const t = useTranslations("ui.avatarStack");
  const format = useFormatter();
  const count = Math.max(total ?? people.length, people.length);
  const shown = people.slice(0, max);
  const extra = count - shown.length;

  const summary = t("going", { count });
  const names = people.map((p) => p.name);
  const label =
    names.length > 0
      ? t("goingNames", { summary, names: format.list(names, { type: "conjunction" }) })
      : summary;

  return (
    <div
      role="img"
      aria-label={label}
      className={cn("flex items-center", className)}
      data-count={count}
    >
      {count === 0 ? (
        // Nobody yet: an open ring, the brand's "there's a spot for you".
        <span
          aria-hidden="true"
          className={cn("inline-block shrink-0 rounded-pill border-2 border-accent", sizes[size])}
        />
      ) : null}
      {shown.map((p, i) => (
        <Avatar key={p.id} person={p} size={size} className={i > 0 ? "-ms-2" : undefined} />
      ))}
      {extra > 0 ? (
        // `relative` so the chip paints in DOM order, above the (also positioned) avatars before it.
        // dir="ltr": "+3" must stay "+3" in right-to-left text.
        <span
          aria-hidden="true"
          dir="ltr"
          className={cn(
            "relative -ms-2 inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-pill bg-ink px-1.5 text-xs font-medium text-canvas ring-2 ring-surface",
            size === "md" && "h-9 min-w-9 text-sm",
          )}
        >
          +{format.number(extra)}
        </span>
      ) : null}
    </div>
  );
}
