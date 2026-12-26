"use client";

import { buttonClassName } from "@mahol/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";

const VERIFY_PATH = "/verify";

/**
 * Said before anything is typed: plans go live only after the host's ID was checked. The link to send it in never
 * costs them what they wrote: with unsaved changes, `onLeave` saves the draft first.
 */
export function HostCheckNotice({
  state,
  saved,
  incomplete,
  disabled,
  onLeave,
}: {
  state: "needed" | "pending";
  /** They asked to publish, and it was saved as a draft. */
  saved: boolean;
  /** The draft couldn't be saved yet: fields are missing. */
  incomplete: boolean;
  disabled: boolean;
  onLeave?: (to: string) => void;
}) {
  const t = useTranslations("create.hostCheck");
  const pending = state === "pending";
  return (
    <section
      aria-labelledby="host-check"
      data-testid="host-check"
      className="flex flex-col gap-3 rounded-tile bg-sand p-4 text-ink"
    >
      <div className="flex flex-col gap-1">
        <h2 id="host-check" className="text-body font-semibold">
          {t(pending ? "pendingTitle" : "title")}
        </h2>
        <p className="text-meta">{t(pending ? "pendingBody" : "body")}</p>
      </div>
      <div role="status" className="text-meta font-medium empty:hidden">
        {incomplete ? t("incomplete") : saved ? t("saved") : null}
      </div>
      {pending ? null : (
        <div className="flex flex-wrap gap-3">
          <Link
            href={VERIFY_PATH}
            aria-disabled={disabled || undefined}
            className={buttonClassName({ variant: "secondary" })}
            onClick={(event) => {
              if (disabled) event.preventDefault();
              else if (onLeave) {
                event.preventDefault();
                onLeave(VERIFY_PATH);
              }
            }}
          >
            {t("link")}
          </Link>
          {incomplete ? (
            <Link href={VERIFY_PATH} className={buttonClassName({ variant: "ghost" })}>
              {t("leave")}
            </Link>
          ) : null}
        </div>
      )}
    </section>
  );
}
