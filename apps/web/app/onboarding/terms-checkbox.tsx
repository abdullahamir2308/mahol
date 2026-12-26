"use client";

import { LEGAL_PATHS } from "@/lib/auth-paths";
import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";

/** A required, unticked box with its sentence and error. Native: keyboard, screen readers and 44px target. */
export function RequiredCheckbox({
  id,
  name,
  testId,
  checked,
  onCheckedChange,
  error,
  children,
}: {
  id: string;
  name: string;
  testId: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  error?: string;
  children: ReactNode;
}) {
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-2">
      <label
        htmlFor={id}
        className="flex min-h-11 cursor-pointer items-start gap-3 rounded-input border border-line bg-surface p-3"
      >
        <input
          id={id}
          name={name}
          type="checkbox"
          required
          checked={checked}
          onChange={(event) => onCheckedChange(event.target.checked)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="mt-0.5 size-6 shrink-0 cursor-pointer accent-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          data-testid={testId}
        />
        <span className="text-body">{children}</span>
      </label>
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="flex items-start gap-1.5 text-sm font-medium text-accent-text"
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}

/**
 * The required, unticked box to accept the terms, privacy policy and community guidelines (Phase 2.5,
 * G4), shared by onboarding and the consent screen. Each document opens in a new tab so a half-filled
 * form isn't lost.
 * Needs the `consent` catalog namespace.
 */
export function TermsCheckbox({
  id,
  checked,
  onCheckedChange,
  error,
}: {
  id: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  error?: string;
}) {
  const t = useTranslations("consent.terms");
  const link = (href: string) =>
    function DocumentLink(chunks: ReactNode) {
      return (
        <Link
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-accent-text underline underline-offset-4"
        >
          {chunks}
          <span className="sr-only"> {t("newTab")}</span>
        </Link>
      );
    };
  return (
    <RequiredCheckbox
      id={id}
      name="terms"
      testId="terms-checkbox"
      checked={checked}
      onCheckedChange={onCheckedChange}
      error={error}
    >
      {t.rich("label", {
        terms: link(LEGAL_PATHS.terms),
        privacy: link(LEGAL_PATHS.privacy),
        guidelines: link(LEGAL_PATHS.guidelines),
      })}
    </RequiredCheckbox>
  );
}
