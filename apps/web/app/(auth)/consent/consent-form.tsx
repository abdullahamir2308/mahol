"use client";

import type { ProfileLocale } from "@mahol/core";
import { Button } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { TermsCheckbox } from "../../onboarding/terms-checkbox";
import { acceptTerms } from "./actions";
import type { ConsentErrorCode } from "./errors";

/**
 * The one-time acceptance screen's form: the unticked box and "Accept and continue". Only the box is
 * checked here: zod stays out of this page's JavaScript (about 27 KB gzip, docs/qa/phase-1/bundle-budget.md).
 * The server action validates the whole input with `consentSchema` and the database checks the version.
 */
export function ConsentForm({
  next,
  version,
  locale,
}: {
  next: string;
  /** The version of the terms shown on this page (`get_my_account_status().legal_version`). */
  version: string;
  locale: ProfileLocale;
}) {
  const t = useTranslations("consent");
  const router = useRouter();
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<ConsentErrorCode | null>(null);
  const [pending, startTransition] = useTransition();

  function fail(code: ConsentErrorCode) {
    setError(code);
    document.getElementById("consent-terms")?.focus();
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!checked) {
      fail("terms_required");
      return;
    }
    startTransition(async () => {
      try {
        // On success the action redirects to `next`; it only returns when something is wrong.
        const result = await acceptTerms({ accepted: true, version, locale }, next);
        if (!result) return;
        if (result.error === "terms_outdated") {
          // A newer version was published while this page was open: show it and ask again.
          setChecked(false);
          router.refresh();
        }
        fail(result.error);
      } catch (err) {
        // redirect() is delivered as a thrown control-flow signal inside transitions; let it through.
        if (err && typeof err === "object" && "digest" in err) throw err;
        fail("network");
      }
    });
  }

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4" data-testid="consent-form">
      <TermsCheckbox
        id="consent-terms"
        checked={checked}
        onCheckedChange={(value) => {
          setChecked(value);
          setError(null);
        }}
        error={error ? t(`errors.${error}`) : undefined}
      />
      <Button type="submit" size="lg" fullWidth loading={pending}>
        {t("submit")}
      </Button>
    </form>
  );
}
