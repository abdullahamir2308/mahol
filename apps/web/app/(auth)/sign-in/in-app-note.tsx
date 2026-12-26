"use client";

import { Button } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

/** Inside another app's browser Google refuses to sign people in: how to open the normal browser. */
export function InAppNote() {
  const t = useTranslations("auth.signIn");
  const [status, setStatus] = useState("");
  // Our app on an iPhone's home screen looks the same to the server, but there is no menu to open there.
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- known only in the browser
    setInstalled((navigator as Navigator & { standalone?: boolean }).standalone === true);
  }, []);
  if (installed) return null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setStatus(t("linkCopied"));
    } catch {
      setStatus(t("copyFailed"));
    }
  }

  return (
    <section
      data-testid="in-app-note"
      aria-labelledby="in-app-title"
      className="flex flex-col gap-2 rounded-card border border-line bg-sand p-4"
    >
      <h2 id="in-app-title" className="text-base font-medium">
        {t("inAppTitle")}
      </h2>
      <p className="text-sm">{t("inAppBody")}</p>
      <Button variant="secondary" onClick={() => void copy()} className="self-start">
        {t("copyLink")}
      </Button>
      <p role="status" aria-live="polite" className="text-sm text-muted empty:hidden">
        {status}
      </p>
    </section>
  );
}
