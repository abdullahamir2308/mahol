import { Mark } from "@mahol/ui";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { LanguageSwitcher } from "../(shell)/_components/language-switcher";
import { LegalLinks } from "./_components/legal-links";

/**
 * Frame of /terms, /privacy and /guidelines (public): home link, language switch, one calm reading
 * column, and the links to the other legal pages. No sign-in needed (lib/auth-paths.ts).
 */
export default async function LegalLayout({ children }: { children: ReactNode }) {
  const [shell, brand] = await Promise.all([getTranslations("shell"), getTranslations("brand")]);
  const brandName = brand("name");
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[44rem] flex-col px-4 lg:px-8">
      <header className="flex items-center justify-between py-2 lg:py-4">
        <Link
          href="/"
          aria-label={shell("homeLabel", { brand: brandName })}
          className="flex min-h-11 items-center gap-2 rounded-pill"
        >
          <Mark size={28} />
          <span aria-hidden="true" className="text-heading">
            {brandName}
          </span>
        </Link>
        <LanguageSwitcher />
      </header>
      <main id="main" className="flex flex-1 flex-col gap-6 pt-4 pb-12">
        {children}
      </main>
      <footer className="border-t border-line py-4">
        <LegalLinks />
      </footer>
    </div>
  );
}
