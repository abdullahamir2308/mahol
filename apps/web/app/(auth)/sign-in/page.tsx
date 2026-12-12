import { pickMessages } from "@mahol/i18n";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { getSessionUser } from "../../../lib/auth";
import { continuePath, safeNextPath } from "../../../lib/auth-paths";
import { AuthFrame } from "../_components/auth-frame";
import { SignInForm } from "./sign-in-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("auth.signIn"))("title") };
}

/** S2 sign-in: phone (+92) -> SMS code. `?next=` (relative paths only) is where to return after. */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next: rawNext } = await searchParams;
  const next = safeNextPath(Array.isArray(rawNext) ? rawNext[0] : rawNext);

  // Already signed in: skip straight to onboarding or the destination.
  if (await getSessionUser()) redirect(continuePath(next));

  const [messages, locale] = await Promise.all([getMessages(), getLocale()]);
  return (
    <AuthFrame>
      <NextIntlClientProvider messages={pickMessages(messages, ["ui", "auth", "brand"])}>
        <SignInForm next={next} locale={locale} />
      </NextIntlClientProvider>
    </AuthFrame>
  );
}
