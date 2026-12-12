"use client";

import { track } from "@/lib/analytics";
import { cn, LazySheet } from "@mahol/ui";
import { ArrowLeft, Share2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ShareActions, type ShareLabels } from "./share-actions";

const circle =
  "press flex size-11 items-center justify-center rounded-pill bg-canvas text-ink shadow-float " +
  "transition-colors duration-150 hover:bg-sand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

/**
 * Floating cream circles on the plan hero (design.md 2.7.6): back on the start side, share on the
 * end side. Back returns to the previous page when it was ours, otherwise to `fallbackHref`. Share
 * opens the device share sheet where there is one, else a sheet with WhatsApp and copy-link.
 */
export function HeroActions({
  fallbackHref,
  backLabel,
  shareLabel,
  share,
}: {
  fallbackHref: string;
  backLabel: string;
  shareLabel: string;
  share: { url: string; title: string; message: string; whatsappHref: string; labels: ShareLabels };
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  function back(event: React.MouseEvent<HTMLAnchorElement>) {
    const fromUs =
      typeof document !== "undefined" &&
      document.referrer.startsWith(window.location.origin) &&
      window.history.length > 1;
    if (fromUs) {
      event.preventDefault();
      router.back();
    }
  }

  /** The phone's own share sheet when there is one; otherwise our sheet opens (LazySheet). */
  function onShare(event: React.MouseEvent<HTMLElement>) {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      event.preventDefault();
      track("plan_shared", { channel: "native_share" });
      navigator.share({ title: share.title, text: share.message, url: share.url }).catch(() => {
        // Closing the share sheet rejects with AbortError; nothing to report.
      });
    }
  }

  return (
    <>
      <Link href={fallbackHref} onClick={back} aria-label={backLabel} className={cn(circle)}>
        <ArrowLeft aria-hidden="true" className="size-5 rtl:-scale-x-100" />
      </Link>
      <LazySheet
        open={open}
        onOpenChange={setOpen}
        title={share.labels.title}
        trigger={
          <button type="button" onClick={onShare} aria-label={shareLabel} className={circle}>
            <Share2 aria-hidden="true" className="size-5" />
          </button>
        }
      >
        <ShareActions
          url={share.url}
          title={share.title}
          message={share.message}
          whatsappHref={share.whatsappHref}
          labels={share.labels}
        />
      </LazySheet>
    </>
  );
}
