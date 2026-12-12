import { Mark } from "@mahol/ui";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { LanguageSwitcher } from "../../(shell)/_components/language-switcher";

/** Mobile-first frame for sign-in and onboarding: mark (home link), language switch, one column. */
export async function AuthFrame({ children }: { children: ReactNode }) {
  const t = await getTranslations("shell");
  const brand = (await getTranslations("brand"))("name");
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col">
      <header className="flex items-center justify-between px-4 py-2">
        <Link
          href="/"
          aria-label={t("homeLabel", { brand })}
          className="flex size-11 items-center justify-center rounded-pill"
        >
          <Mark size={28} />
        </Link>
        <LanguageSwitcher />
      </header>
      <main id="main" className="flex flex-1 flex-col px-4 pb-10 pt-4">
        {children}
      </main>
    </div>
  );
}
