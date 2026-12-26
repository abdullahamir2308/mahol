import type { Locale } from "@mahol/i18n";
import { getLocale, getTranslations } from "next-intl/server";
import { isolateName } from "@/app/p/[id]/_lib/person-name";
import { BlockButton, FamilyShareButton, ReportButton, SafetyMenu } from "./safety-buttons";
import { SafetyIntl } from "./safety-intl";

/*
 * Server entry points for the plan page and profiles (W2.5). Each brings its own strings and catalog
 * slice, so the pages only drop in one element. Render them only for signed-in, onboarded viewers;
 * the database refuses anything else anyway.
 */

/** "…" on the plan page's host card: report or block the host. */
export async function HostSafetyMenu({ hostId, hostName }: { hostId: string; hostName: string }) {
  const t = await getTranslations("safety");
  // Names are Latin even in Urdu text; isolate them so the full stop stays with the name.
  const name = isolateName(hostName, (await getLocale()) as Locale);
  return (
    <SafetyIntl>
      <SafetyMenu
        label={t("menu.label")}
        userId={hostId}
        labels={{
          reportUser: t("report.buttonNamed", { name }),
          blockUser: t("block.buttonNamed", { name }),
          reportPlan: t("report.title.plan"),
        }}
      />
    </SafetyIntl>
  );
}

/** Quiet "Report this plan" link-button at the end of the plan page. */
export async function ReportPlanButton({ planId }: { planId: string }) {
  const t = await getTranslations("safety.report");
  return (
    <SafetyIntl sections={["report"]}>
      <ReportButton
        target={{ type: "plan", id: planId }}
        label={t("title.plan")}
        className="self-start text-muted"
      />
    </SafetyIntl>
  );
}

/** "Share with family" for the host and approved members (S15). */
export async function FamilyShareEntry({ planId }: { planId: string }) {
  const t = await getTranslations("share.family");
  return (
    <SafetyIntl sections={[]} share>
      <FamilyShareButton planId={planId} label={t("button")} className="w-full" />
    </SafetyIntl>
  );
}

/** Report and Block under somebody's profile header (/u/<id>). */
export async function ProfileSafetyActions({ userId }: { userId: string }) {
  const t = await getTranslations("safety");
  return (
    <SafetyIntl sections={["report", "block"]}>
      <div className="flex flex-wrap justify-center gap-2">
        <ReportButton target={{ type: "user", id: userId }} label={t("report.button")} />
        <BlockButton userId={userId} label={t("block.button")} />
      </div>
    </SafetyIntl>
  );
}
