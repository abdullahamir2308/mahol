"use client";

import { Button } from "@mahol/ui";
import { Eye, EyeOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { FormError } from "../../_components/form-error";
import { viewVerificationAction, type VerificationDocuments } from "../actions";

const KEYS = ["front", "back", "selfie"] as const;

/**
 * The ID documents of one request, opened on demand. Opening is recorded in the audit log, so the list
 * shows no document until a moderator asks for it. Plain <img> tags on purpose: the image optimiser would
 * copy the documents to a cache that outlives the five-minute link.
 */
export function VerificationDocumentsPanel({ verificationId }: { verificationId: string }) {
  const t = useTranslations("admin.verifications");
  const te = useTranslations("admin.errors");
  const [documents, setDocuments] = useState<VerificationDocuments | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function open() {
    setError(null);
    startTransition(async () => {
      let result;
      try {
        result = await viewVerificationAction({ verificationId });
      } catch {
        setError(te("network"));
        return;
      }
      if (result.ok) setDocuments(result.documents);
      else setError(te(result.code));
    });
  }

  if (!documents) {
    return (
      <div className="flex flex-col gap-2">
        <div>
          <Button
            variant="secondary"
            onClick={open}
            loading={pending}
            startIcon={<Eye aria-hidden="true" className="size-5" />}
            data-testid="show-documents"
          >
            {t("showDocuments")}
          </Button>
        </div>
        <p className="text-meta text-muted">{t("showDocumentsNote")}</p>
        {error ? <FormError>{error}</FormError> : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="documents">
      <ul className="grid gap-3 sm:grid-cols-3">
        {KEYS.map((key) => {
          const url = documents[key];
          return (
            <li key={key} className="flex flex-col gap-1">
              <p className="text-caption text-muted">{t(key)}</p>
              {url ? (
                // eslint-disable-next-line @next/next/no-img-element -- no image optimiser for ID documents (see above)
                <img
                  src={url}
                  alt={t(key)}
                  referrerPolicy="no-referrer"
                  className="aspect-[4/3] w-full rounded-input border border-line bg-sand object-contain"
                />
              ) : (
                <p className="text-meta text-muted">{t("previewUnavailable")}</p>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-meta text-muted">
        {t("previewNote", { minutes: Math.round(documents.expiresInSeconds / 60) })}
      </p>
      <div>
        <Button
          variant="ghost"
          onClick={() => setDocuments(null)}
          startIcon={<EyeOff aria-hidden="true" className="size-5" />}
        >
          {t("hideDocuments")}
        </Button>
      </div>
    </div>
  );
}
