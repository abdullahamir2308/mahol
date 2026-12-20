"use client";

import { buttonClassName, type ButtonVariant } from "@mahol/ui";
import { useRef, useState, type FormEvent } from "react";
import { resetAnalytics } from "../../../lib/analytics";
import { SIGN_OUT_PATH } from "../../../lib/auth-paths";

/** Longest we hold the sign-out for push cleanup (a slow network must not trap anyone signed in). */
export const PUSH_CLEANUP_TIMEOUT_MS = 2_500;

/**
 * Removes this browser's push subscription (server row and browser) before the session ends, so a
 * shared phone stops getting the previous person's notifications (W2.5 carry-over). Loaded on demand;
 * never throws and never takes longer than `timeoutMs`.
 */
export async function cleanUpPushBeforeSignOut(
  timeoutMs: number = PUSH_CLEANUP_TIMEOUT_MS,
  load: () => Promise<{ run(): Promise<void> }> = async () => {
    const push = await import("../../../lib/push/client");
    return { run: () => push.disablePush(push.browserPushEnv()) };
  },
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  const work = load()
    .then((task) => task.run())
    .catch(() => undefined);
  await Promise.race([work, timeout]);
  clearTimeout(timer);
}

/**
 * Sign-out for any page (e.g. S9 profile, S14 safety settings). A plain form POST, so it works
 * before hydration; when JS is running it first turns push off for this browser (disablePush) and
 * forgets the analytics identity on this device.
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
  const ready = useRef(false);
  const [busy, setBusy] = useState(false);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    resetAnalytics();
    if (ready.current) return;
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const form = event.currentTarget;
    void cleanUpPushBeforeSignOut().finally(() => {
      ready.current = true;
      // submit() skips onSubmit, so this posts straight to /auth/sign-out.
      form.submit();
    });
  }

  return (
    <form action={SIGN_OUT_PATH} method="post" onSubmit={onSubmit}>
      <button
        type="submit"
        aria-busy={busy || undefined}
        disabled={busy}
        className={buttonClassName({ variant, className })}
      >
        {label}
      </button>
    </form>
  );
}
