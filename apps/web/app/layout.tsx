import { dirOf } from "@mahol/i18n";
import { UiProvider } from "@mahol/ui";
import type { Metadata, Viewport } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { Noto_Naskh_Arabic, Outfit } from "next/font/google";
import type { ReactNode } from "react";
import { ServiceWorkerRegister } from "./_pwa/sw-register";
import "./globals.css";

// Brand fonts (design.md 2.2): Outfit until the designer's font arrives, Noto Naskh Arabic (not Nastaliq) for Urdu.
// Variable fonts = one file each; subsets keep them small; `swap` shows text immediately.
const outfit = Outfit({ subsets: ["latin"], display: "swap", variable: "--font-outfit" });
const naskh = Noto_Naskh_Arabic({
  subsets: ["arabic"],
  display: "swap",
  variable: "--font-naskh",
  // Not preloaded for everyone: the browser fetches it as soon as Urdu text is laid out.
  preload: false,
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("brand");
  return {
    title: { default: t("name"), template: `%s · ${t("name")}` },
    description: t("tagline"),
    applicationName: t("name"),
    manifest: "/manifest.webmanifest",
    icons: {
      icon: [
        { url: "/favicon.ico", sizes: "any" },
        { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
      ],
      apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
    },
    appleWebApp: { capable: true, title: t("name"), statusBarStyle: "default" },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover", // lets the bottom nav use the safe-area inset
  themeColor: "#FBF6EE", // canvas
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const dir = dirOf(locale as "en" | "ur");
  return (
    <html lang={locale} dir={dir} className={`${outfit.variable} ${naskh.variable}`}>
      <body className="bg-canvas text-ink antialiased">
        <UiProvider dir={dir}>{children}</UiProvider>
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
