import { LanguageSwitcher } from "@/app/(shell)/_components/language-switcher";
import { pickMessages } from "@mahol/i18n";
import { Mark, ToastProvider } from "@mahol/ui";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Frame for the shareable plan page: readable logged out, so no bottom nav and no sign-in wall.
 * The `ui` namespace and a toast host are provided here for the two small client islands on the page
 * (join and share); the rest of the page is server-rendered with no client JavaScript.
 */
export default async function PlanLayout({ children }: { children: ReactNode }) {
  const [t, brand, messages] = await Promise.all([
    getTranslations("shell"),
    getTranslations("brand"),
    getMessages(),
  ]);

  return (
    // Toasts sit above the action area at the bottom of the screen.
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col [--mahol-toast-offset:1.5rem]">
      <a
        href="#main"
        className="sr-only z-50 rounded-pill bg-ink px-4 py-2 text-canvas focus:not-sr-only focus:absolute focus:start-4 focus:top-2"
      >
        {t("skipToContent")}
      </a>
      <header className="flex items-center justify-between px-4 py-2">
        <Link
          href="/"
          aria-label={t("homeLabel", { brand: brand("name") })}
          className="flex size-11 items-center justify-center rounded-pill"
        >
          <Mark size={28} />
        </Link>
        <LanguageSwitcher />
      </header>
      <main
        id="main"
        tabIndex={-1}
        className="flex-1 px-4 pb-[calc(2rem+env(safe-area-inset-bottom))] outline-none"
      >
        <NextIntlClientProvider messages={pickMessages(messages, ["ui"])}>
          <ToastProvider>{children}</ToastProvider>
        </NextIntlClientProvider>
      </main>
    </div>
  );
}
