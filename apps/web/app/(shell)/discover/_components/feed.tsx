import { TIME_ZONE } from "@mahol/i18n";
import type { DiscoverPlan } from "@mahol/db";
import { getFormatter, getTranslations } from "next-intl/server";
import { groupByDay } from "../_lib/day-groups";
import type { FeedGroup } from "./plan-list";
import { PlanItems, type PlanItemsContext } from "./plan-items";

/**
 * Server-rendered day groups for the feed: "Today · Saturday", "Tomorrow · Sunday", then
 * "Fri, 18 Dec" (Karachi calendar, the viewer's language).
 */
export async function feedGroups(
  plans: readonly DiscoverPlan[],
  context: PlanItemsContext,
  { priorityFirst = false, now = new Date() }: { priorityFirst?: boolean; now?: Date } = {},
): Promise<FeedGroup[]> {
  const [t, format] = await Promise.all([getTranslations("discover.day"), getFormatter()]);
  return groupByDay(plans, now).map((group, index) => {
    let label = "";
    if (group.key !== "unknown") {
      const noon = new Date(`${group.key}T12:00:00+05:00`);
      const weekday = format.dateTime(noon, { weekday: "long", timeZone: TIME_ZONE });
      label =
        group.relative === "today"
          ? t("today", { weekday })
          : group.relative === "tomorrow"
            ? t("tomorrow", { weekday })
            : format.dateTime(noon, {
                weekday: "short",
                day: "numeric",
                month: "short",
                timeZone: TIME_ZONE,
              });
    }
    return {
      key: group.key,
      label,
      items: (
        <PlanItems
          plans={group.items}
          context={context}
          priorityFirst={priorityFirst && index === 0}
        />
      ),
    };
  });
}
