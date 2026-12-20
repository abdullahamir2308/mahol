import { buttonClassName } from "@mahol/ui";
import { ClipboardCheck, Star } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";

/**
 * The prompt on the plan page after the plan has started: the host marks who came, a member rates it
 * (both lead to /plans/<id>/after). A card, not a banner, so it sits calmly in the page flow.
 */
export function AfterEntryCard({
  planId,
  kind,
}: {
  planId: string;
  kind: "hostMark" | "hostAfter" | "memberRate";
}) {
  const t = useTranslations(`after.entry.${kind}`);
  const Icon = kind === "memberRate" ? Star : ClipboardCheck;
  return (
    <section
      aria-labelledby={`after-entry-${planId}`}
      data-testid="after-entry"
      className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded-pill bg-sand text-ink"
        >
          <Icon className="size-5" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={`after-entry-${planId}`} className="text-body font-semibold text-ink">
            {t("title")}
          </h2>
          <p className="text-meta text-muted">{t("description")}</p>
        </div>
      </div>
      <Link
        href={`/plans/${planId}/after`}
        className={buttonClassName({ className: "self-start" })}
        data-testid="after-entry-link"
      >
        {t("cta")}
      </Link>
    </section>
  );
}
