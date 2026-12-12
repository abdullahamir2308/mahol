"use client";

import { track } from "@/lib/analytics";
import { Button, buttonClassName, useToast } from "@mahol/ui";
import { Copy, MessageCircle, Share2 } from "lucide-react";
import { useSyncExternalStore } from "react";

export interface ShareLabels {
  whatsapp: string;
  copy: string;
  copied: string;
  copyFailed: string;
  copyFailedHint: string;
  more: string;
}

const noopSubscribe = () => () => {};
const canNativeShare = () =>
  typeof navigator !== "undefined" && typeof navigator.share === "function";

/**
 * Share row: WhatsApp first (the link people actually use in Pakistan), then copy-link with a toast, and
 * the device's own share sheet when the browser has one (Web Share API).
 */
export function ShareActions({
  url,
  title,
  message,
  whatsappHref,
  labels,
}: {
  /** Absolute link to the plan. */
  url: string;
  title: string;
  /** The text WhatsApp / the share sheet carries (already contains the link). */
  message: string;
  whatsappHref: string;
  labels: ShareLabels;
}) {
  const { toast } = useToast();
  // False on the server and during hydration, so the markup matches; true afterwards where supported.
  const nativeShare = useSyncExternalStore(noopSubscribe, canNativeShare, () => false);

  async function copy() {
    track("plan_shared", { channel: "copy_link" });
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: labels.copied, tone: "success" });
    } catch {
      toast({ title: labels.copyFailed, description: labels.copyFailedHint, tone: "error" });
    }
  }

  async function share() {
    track("plan_shared", { channel: "native_share" });
    try {
      await navigator.share({ title, text: message, url });
    } catch {
      // Closing the share sheet rejects with AbortError; nothing to report.
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <a
        href={whatsappHref}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => track("plan_shared", { channel: "whatsapp" })}
        className={buttonClassName({ size: "lg", fullWidth: true })}
      >
        <MessageCircle aria-hidden="true" className="size-5" />
        {labels.whatsapp}
      </a>
      <div className="flex flex-wrap gap-3">
        <Button
          variant="secondary"
          className="flex-1"
          startIcon={<Copy aria-hidden="true" className="size-5" />}
          onClick={copy}
        >
          {labels.copy}
        </Button>
        {nativeShare ? (
          <Button
            variant="secondary"
            className="flex-1"
            startIcon={<Share2 aria-hidden="true" className="size-5" />}
            onClick={share}
          >
            {labels.more}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
