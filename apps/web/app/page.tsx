import { buttonClassName } from "@mahol/ui";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";

/**
 * PLACEHOLDER landing (W1.3). W1.4 replaces this with S1 (value prop, 3 live plans, "Join with phone").
 * Uses the real primary lockup from brand/ (English) or the Urdu lockup, exported by `pnpm icons`.
 */
export default async function Home() {
  const locale = await getLocale();
  const t = await getTranslations("pages.home");
  const brand = await getTranslations("brand");
  const urdu = locale === "ur";
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col items-center justify-center gap-6 px-6 py-12 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized static brand lockup (3x PNG); the image optimizer adds nothing here */}
      <img
        src={urdu ? "/brand/lockup-ur.png" : "/brand/lockup-en.png"}
        // Intrinsic sizes keep the layout from shifting: 834x271 (en) and 622x268 (ur) shown at 240 / 220px wide.
        width={urdu ? 220 : 240}
        height={urdu ? 95 : 78}
        alt={brand("logoAlt", { brand: brand("name") })}
        className="h-auto max-w-full"
      />
      <p className="text-lg text-muted">{brand("tagline")}</p>
      <div className="flex max-w-sm flex-col gap-2">
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="text-base text-muted">{t("description")}</p>
      </div>
      <Link href="/discover" className={buttonClassName({ size: "lg" })}>
        {t("cta")}
      </Link>
    </main>
  );
}
