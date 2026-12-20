import type { SlaState } from "@mahol/core";
import { Badge } from "@mahol/ui";
import { CircleAlert, CircleCheck, Clock } from "lucide-react";
import { getTranslations } from "next-intl/server";

/** Where a report stands against the 24-hour target. An icon and words, never colour alone. */
export async function SlaBadge({ state }: { state: SlaState }) {
  const t = await getTranslations("admin.sla");
  const tone = state === "breached" || state === "missed" ? "accent" : "outline";
  const icon =
    state === "breached" || state === "missed" ? (
      <CircleAlert className="size-4" />
    ) : state === "met" ? (
      <CircleCheck className="size-4" />
    ) : (
      <Clock className="size-4" />
    );
  return (
    <Badge tone={tone} icon={icon} data-sla={state}>
      {t(state)}
    </Badge>
  );
}
