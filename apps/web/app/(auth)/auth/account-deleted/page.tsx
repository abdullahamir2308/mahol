import { buttonClassName } from "@mahol/ui";
import { CircleCheck } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AuthFrame } from "../../_components/auth-frame";
import { ForgetThisDevice } from "./forget-this-device";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: (await getTranslations("safety.data.delete.done"))("title"),
    robots: { index: false },
  };
}

/**
 * After "Delete account" (S18, W2.8): the account is gone and the session cookies are cleared by the
 * server action, which redirects here (a public page under /auth/). This browser then forgets its push
 * subscription and analytics identity.
 */
export default async function AccountDeletedPage() {
  const t = await getTranslations("safety.data.delete.done");
  return (
    <AuthFrame>
      <div role="status" data-testid="account-deleted" className="flex flex-col items-start gap-4">
        <h1 className="flex items-center gap-2 text-title">
          <CircleCheck aria-hidden="true" className="size-6 shrink-0 text-accent-text" />
          {t("title")}
        </h1>
        <p className="text-body text-muted">{t("description")}</p>
        {/* A full page load: nothing of the signed-in app stays in memory. */}
        <a href="/" className={buttonClassName({ variant: "secondary" })}>
          {t("home")}
        </a>
      </div>
      <ForgetThisDevice />
    </AuthFrame>
  );
}
