"use client";

import { buttonClassName, type ButtonVariant } from "@mahol/ui";
import { resetAnalytics } from "../../../lib/analytics";
import { SIGN_OUT_PATH } from "../../../lib/auth-paths";

/**
 * Sign-out for any page (e.g. S9 profile, S18 settings). A plain form POST, so it works before
 * hydration; when JS is running it also forgets the analytics identity on this device.
 * Pass the label from the server: `label={t("auth.signOut")}` (no NextIntlClientProvider needed).
 */
export function SignOutButton({
  label,
  variant = "secondary",
  className,
}: {
  label: string;
  variant?: ButtonVariant;
  className?: string;
}) {
  return (
    <form action={SIGN_OUT_PATH} method="post" onSubmit={() => resetAnalytics()}>
      <button type="submit" className={buttonClassName({ variant, className })}>
        {label}
      </button>
    </form>
  );
}
