import { DesktopTopBar } from "@/app/(shell)/_components/desktop-top-bar";
import { LanguageSwitcher } from "@/app/(shell)/_components/language-switcher";
import { getSessionUser } from "@/lib/auth";
import { enforceAccountGate } from "@/lib/auth-profile-enforce";
import { pickMessages } from "@mahol/i18n";
import { Mark, ToastProvider } from "@mahol/ui";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Frame for the shareable plan page: readable logged out, so no bottom nav and no sign-in wall. On
 * phones the page's action bar sits at the bottom; from 1024px the desktop top bar frames it.
 * The `ui` namespace and a toast host are provided here for the two small client islands on the page
 * (join and share); the rest of the page is server-rendered with no client JavaScript.
 */
export default async function PlanLayout({ children }: { children: ReactNode }) {
  // Public to signed-out visitors; with a session, the same account gate as the rest of the app.
  await enforceAccountGate();
  const [t, brand, messages, user] = await Promise.all([
    getTranslations("shell"),
    getTranslations("brand"),
    getMessages(),
    getSessionUser(),
  ]);

  return (
    // Toasts sit above the bottom action bar on phones (5.5rem = ACTION_BAR_HEIGHT).
    <div className="flex min-h-dvh w-full flex-col [--mahol-toast-offset:calc(5.5rem+env(safe-area-inset-bottom)+0.75rem)] lg:[--mahol-toast-offset:1.5rem]">
      <a
        href="#main"
        className="sr-only z-50 rounded-pill bg-ink px-4 py-2 text-canvas focus:not-sr-only focus:absolute focus:start-4 focus:top-2"
      >
        {t("skipToContent")}
      </a>
      <header className="mx-auto flex w-full max-w-[35rem] items-center justify-between px-4 py-2 lg:hidden">
        <Link
          href="/"
          aria-label={t("homeLabel", { brand: brand("name") })}
          className="flex size-11 items-center justify-center rounded-pill"
        >
          <Mark size={28} />
        </Link>
        <LanguageSwitcher />
      </header>
      <DesktopTopBar signedIn={user !== null} />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-[35rem] flex-1 px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom)+2rem)] outline-none lg:max-w-[75rem] lg:px-8 lg:pb-16"
      >
        <NextIntlClientProvider messages={pickMessages(messages, ["ui"])}>
          <ToastProvider>{children}</ToastProvider>
        </NextIntlClientProvider>
      </main>
    </div>
  );
}
