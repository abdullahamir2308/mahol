"use client";

import { LoadingDots } from "@mahol/ui";
import { WifiOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import type { ChatConnection } from "../_lib/room-controller";

/** A short blip shouldn't flash a banner: "reconnecting" shows only after this long. */
const RECONNECT_BANNER_DELAY_MS = 2_000;

/**
 * Says what's going on with the connection: offline (with how many messages are waiting) or
 * reconnecting. Nothing while it is live. It is a polite live region, not an alert: the messages are
 * safe and will be sent, so it informs and does not interrupt.
 */
export function ConnectionBanner({
  connection,
  waiting,
}: {
  connection: ChatConnection;
  waiting: number;
}) {
  const t = useTranslations("chat.banner");
  const [late, setLate] = useState(false);

  useEffect(() => {
    if (connection !== "reconnecting") return;
    const timer = setTimeout(() => setLate(true), RECONNECT_BANNER_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [connection]);

  const offline = connection === "offline";
  const reconnecting = connection === "reconnecting" && late;

  return (
    <div role="status" aria-live="polite" data-connection={connection}>
      {offline || reconnecting ? (
        <div className="flex items-start gap-3 border-b border-line bg-sand px-4 py-2.5 text-meta text-ink">
          {offline ? (
            <WifiOff aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          ) : (
            <span className="mt-0.5 shrink-0">
              <LoadingDots decorative size={20} />
            </span>
          )}
          <span className="flex flex-col">
            <span>{offline ? t("offline") : t("reconnecting")}</span>
            {waiting > 0 ? (
              <span className="text-caption text-muted">{t("queued", { count: waiting })}</span>
            ) : null}
          </span>
        </div>
      ) : null}
    </div>
  );
}
