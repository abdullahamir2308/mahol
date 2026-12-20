import { getSessionUser } from "@/lib/auth";
import { getWhenFormatter } from "@/app/p/[id]/_lib/when";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTranslations } from "next-intl/server";
import { loadDayOf, type DayOfInput } from "../_lib/day-of";
import { AfterEntryCard } from "./after-entry-card";
import type { ConfirmLabels } from "./confirm-panel";
import { LazyConfirmPanel } from "./confirm-panel-lazy";

/**
 * The plan page's day-of area (design.md 2.5 flow 1): "Are you still coming?" within 24 hours before
 * the start, "Mark who came" for the host once it has started, and "How was it?" once it is over.
 * Renders nothing when none of them applies, so the page costs a single database read at most.
 */
export async function DayOfPanel({ planId, plan }: { planId: string; plan: DayOfInput }) {
  const user = await getSessionUser();
  if (!user) return null;
  const view = await loadDayOf(await createSupabaseServerClient(), user.id, planId, plan);

  switch (view.kind) {
    case "none":
      return null;
    case "host_mark":
      return <AfterEntryCard planId={planId} kind="hostMark" />;
    case "host_after":
      return <AfterEntryCard planId={planId} kind="hostAfter" />;
    case "member_rate":
      return <AfterEntryCard planId={planId} kind="memberRate" />;
    case "confirm": {
      const [t, leave, when] = await Promise.all([
        getTranslations("after.confirm"),
        getTranslations("myPlans.leave.errors"),
        getWhenFormatter(),
      ]);
      const labels: ConfirmLabels = {
        title: t("title"),
        description: t("description", { when: when.when(new Date(plan.startsAt), "short") }),
        yes: t("yes"),
        confirming: t("confirming"),
        cant: t("cant"),
        confirmedTitle: t("confirmedTitle"),
        confirmedDescription: t("confirmedDescription"),
        toastConfirmed: t("toastConfirmed"),
        cantTitle: t("cantTitle"),
        cantDescription: t("cantDescription"),
        lateWarning: t("lateWarning"),
        reasonLabel: t("reasonLabel"),
        reasonHint: t("reasonHint"),
        keep: t("keep"),
        confirmCant: t("confirmCant"),
        toastCancelled: t("toastCancelled"),
        toastCancelledLate: t("toastCancelledLate"),
        genericError: leave("generic"),
      };
      return (
        <LazyConfirmPanel
          planId={planId}
          startsAt={plan.startsAt}
          confirmed={view.confirmed}
          labels={labels}
        />
      );
    }
  }
}
