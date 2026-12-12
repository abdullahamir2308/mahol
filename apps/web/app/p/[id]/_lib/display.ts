import type { PlanAudience, PublicProfile } from "@mahol/db";
import type { Audience } from "@mahol/ui";

/** "Maryam K." for hosts and members; null when the profile is hidden from this viewer. */
export function displayName(
  profile: Pick<PublicProfile, "first_name" | "last_initial"> | null | undefined,
): string | null {
  const first = profile?.first_name?.trim();
  if (!first) return null;
  const initial = profile?.last_initial?.trim();
  return initial ? `${first} ${initial}.` : first;
}

/** Plan audience in the DB to the badge vocabulary (`mixed` is the "open to all" plan). */
export function toCardAudience(audience: PlanAudience): Audience {
  return audience === "mixed" ? "open" : audience;
}
