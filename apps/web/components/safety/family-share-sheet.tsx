"use client";

import { Button, buttonClassName, Sheet } from "@mahol/ui";
import { Copy, Link2, MessageCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, useTransition } from "react";
import {
  createFamilyLinkAction,
  listFamilyLinksAction,
  revokeFamilyLinkAction,
  type FamilyLinkCreated,
  type FamilyLinkRow,
} from "./family-actions";

/**
 * S15 "Share with family" sheet (W2.5, §2.5 flow 5): create a link (shown once) -> WhatsApp or copy;
 * below, the links that work now, each of which can be turned off (the host sees and can turn off
 * every link to the plan). Needs the `ui` and `share.family` namespaces (SafetyIntl share).
 */
export default function FamilyShareSheet({
  open,
  onOpenChange,
  planId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  planId: string;
}) {
  const t = useTranslations("share.family");
  const [created, setCreated] = useState<FamilyLinkCreated | null>(null);
  const [links, setLinks] = useState<FamilyLinkRow[] | null>(null);
  const [isHost, setIsHost] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [pending, startTransition] = useTransition();
  const [busyLink, setBusyLink] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const result = await listFamilyLinksAction({ planId });
      if (result.status === "ok") {
        setLinks(result.links);
        setIsHost(result.isHost);
      }
    } catch {
      // The list is secondary; creating a link still works.
    }
  }, [planId]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    listFamilyLinksAction({ planId })
      .then((result) => {
        if (cancelled || result.status !== "ok") return;
        setLinks(result.links);
        setIsHost(result.isHost);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, planId]);

  function create() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await createFamilyLinkAction({ planId });
        if (result.status === "error") {
          setError(result.message);
          return;
        }
        setCreated(result);
        void refresh();
      } catch {
        setError(t("errors.generic"));
      }
    });
  }

  async function copy() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.url);
      setStatus(t("copied"));
    } catch {
      setStatus(t("copyFailed"));
    }
  }

  async function revoke(id: string) {
    setBusyLink(id);
    setError(null);
    try {
      const result = await revokeFamilyLinkAction({ linkId: id });
      if (result.status === "error") setError(result.message);
      else setStatus(t("links.revoked"));
      await refresh();
    } catch {
      setError(t("errors.generic"));
    } finally {
      setBusyLink(null);
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setCreated(null);
          setError(null);
          setStatus("");
        }
      }}
      title={t("title")}
      description={t("intro")}
    >
      <div className="flex flex-col gap-6" data-testid="family-share-sheet">
        {created ? (
          <section className="flex flex-col gap-3" aria-labelledby="family-link-ready">
            <h3 id="family-link-ready" className="text-body font-semibold text-ink">
              {t("ready")}
            </h3>
            <p
              dir="ltr"
              className="break-all rounded-input border border-line bg-canvas px-3 py-2 text-meta text-ink select-all"
              data-testid="family-link-url"
            >
              {created.url}
            </p>
            <p className="text-meta text-muted">{t("expires", { date: created.expiresLabel })}</p>
            <a
              href={created.whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonClassName({ fullWidth: true })}
              data-testid="family-whatsapp"
            >
              <MessageCircle aria-hidden="true" className="size-5" />
              {t("whatsapp")}
            </a>
            <Button variant="secondary" fullWidth onClick={() => void copy()}>
              <Copy aria-hidden="true" className="size-5" />
              {t("copy")}
            </Button>
            <p className="text-sm text-muted">{t("onlyOnce")}</p>
          </section>
        ) : (
          <Button fullWidth onClick={create} loading={pending} data-testid="family-create">
            <Link2 aria-hidden="true" className="size-5" />
            {t("create")}
          </Button>
        )}

        {error ? (
          <p role="alert" className="text-sm font-medium text-accent-text">
            {error}
          </p>
        ) : null}
        <p role="status" aria-live="polite" className="sr-only">
          {status}
        </p>

        <section className="flex flex-col gap-2" aria-labelledby="family-links-heading">
          <h3 id="family-links-heading" className="text-body font-semibold text-ink">
            {t("links.heading")}
          </h3>
          {isHost ? <p className="text-meta text-muted">{t("links.hostHint")}</p> : null}
          {links === null ? null : links.length === 0 ? (
            <p className="text-meta text-muted">{t("links.empty")}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line" data-testid="family-links">
              {links.map((link) => (
                <li key={link.id} className="flex items-center gap-3 py-2">
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="text-meta font-medium text-ink">
                      {link.mine ? t("links.byYou") : t("links.byMember")}
                    </span>
                    <span className="text-caption text-muted">
                      {t("links.expires", { date: link.expiresLabel })}
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    onClick={() => void revoke(link.id)}
                    loading={busyLink === link.id}
                    aria-label={t("links.revokeLabel", { date: link.createdLabel })}
                  >
                    {t("links.revoke")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Sheet>
  );
}
