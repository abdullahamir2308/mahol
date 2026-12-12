import { useTranslations } from "next-intl";
import { cn } from "../lib/cn";
import { AvatarStack, type AvatarPerson } from "./avatar-stack";
import { Skeleton } from "./skeleton";

export interface FacepileProps {
  /** People whose first names the viewer may see (hidden profiles are left out but still counted in `total`). */
  people: readonly AvatarPerson[];
  /** Everyone going, including people not in `people`. */
  total?: number;
  /** Avatars before the "+N" chip. Default 5 (design.md 2.7.5). */
  max?: number;
  /** Show the first-names line ("Sara, Hina and 4 others"). Default true. */
  showNames?: boolean;
  size?: "sm" | "md";
  loading?: boolean;
  className?: string;
}

/**
 * Initials (or allowed photos), max 5 + "+N", and a first-names line that turns a number into people
 * (design.md 2.7.5, Luma). The avatar row is announced once ("6 people going: Sara, Hina, ..."); the names line is
 * then hidden from assistive tech so nothing is read twice.
 */
export function Facepile({
  people,
  total,
  max = 5,
  showNames = true,
  size = "md",
  loading = false,
  className,
}: FacepileProps) {
  const t = useTranslations("ui.facepile");
  if (loading) {
    return (
      <div aria-hidden="true" className={cn("flex items-center gap-3", className)}>
        <Skeleton className="h-9 w-28 rounded-pill" />
        <Skeleton className="h-4 w-32" />
      </div>
    );
  }
  const count = Math.max(total ?? people.length, people.length);
  const names = people.map((p) => p.name);
  const others = count - Math.min(names.length, 2);

  let line: string | null = null;
  if (names.length === 0) line = count > 0 ? t("anonymous", { count }) : null;
  else if (count === 1) line = names[0]!;
  else if (count === 2 && names.length >= 2) line = t("two", { a: names[0]!, b: names[1]! });
  else if (names.length === 1) line = t("oneAndOthers", { a: names[0]!, count: count - 1 });
  else line = t("many", { a: names[0]!, b: names[1]!, count: others });

  return (
    <div className={cn("flex min-w-0 items-center gap-3", className)}>
      <AvatarStack people={people} total={count} max={max} size={size} />
      {showNames && line ? (
        <p aria-hidden="true" className="min-w-0 text-meta break-words text-muted">
          {line}
        </p>
      ) : null}
    </div>
  );
}
