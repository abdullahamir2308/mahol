"use client";

import { ShareActions } from "@/app/p/[id]/_components/share-actions";
import { buttonClassName, Sheet } from "@mahol/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { SharePayload } from "../_lib/share-payload";
import { PlanPreview, type PreviewInput } from "./plan-preview";

/** Shown right after publishing: WhatsApp first, then copy link (design.md §2.5 flow 2). */
export function ShareSheet({
  planId,
  share,
  preview,
  onClose,
}: {
  planId: string;
  share: SharePayload;
  preview: PreviewInput;
  onClose: () => void;
}) {
  const t = useTranslations("create.share");
  const tShare = useTranslations("share");

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title")}
      description={t("description")}
    >
      <div className="flex flex-col gap-5">
        <PlanPreview input={preview} compact />
        <ShareActions
          url={share.url}
          title={share.title}
          message={share.message}
          whatsappHref={share.whatsappHref}
          labels={{
            title: tShare("title"),
            whatsapp: tShare("whatsapp"),
            copy: tShare("copy"),
            copied: tShare("copied"),
            copyFailed: tShare("copyFailed"),
            copyFailedHint: tShare("copyFailedHint"),
            more: tShare("more"),
          }}
        />
        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <Link href={`/p/${planId}`} className={buttonClassName({ variant: "secondary" })}>
            {t("view")}
          </Link>
          <Link
            href={`/plans/${planId}/requests`}
            className={buttonClassName({ variant: "secondary" })}
          >
            {t("requests")}
          </Link>
          <Link href="/plans" className={buttonClassName({ variant: "ghost" })}>
            {t("done")}
          </Link>
        </div>
      </div>
    </Sheet>
  );
}
