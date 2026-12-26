import { pickSafetyMessages } from "@/components/safety/safety-intl";
import { DATA_EXPORT_PATH } from "@/lib/auth-paths";
import { buttonClassName } from "@mahol/ui";
import { Download } from "lucide-react";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { DeleteAccount } from "../../../(shell)/settings/safety/_components/delete-account";
import { SignOutButton } from "../../_components/sign-out-button";

/**
 * What a person can always do, even when they haven't accepted the terms or their account is paused
 * or closed, or they haven't finished (or can't finish) onboarding: sign out, download their data,
 * delete their account. Shared by /consent, /account-status and /onboarding. None of it needs the account gate: the export route is exempt from the proxy
 * (lib/auth-paths.ts) and the delete action works for any status.
 */
export async function AccountExit({ heading, body }: { heading: string; body: string }) {
  const [t, tAuth, messages] = await Promise.all([
    getTranslations("safety.data"),
    getTranslations("auth"),
    getMessages(),
  ]);
  return (
    <section
      aria-labelledby="account-exit-heading"
      data-testid="account-exit"
      className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4"
    >
      <div className="flex flex-col gap-1">
        <h2 id="account-exit-heading" className="text-heading">
          {heading}
        </h2>
        <p className="text-meta text-muted">{body}</p>
      </div>
      <div className="flex flex-col items-start gap-3">
        <SignOutButton label={tAuth("signOut")} />
        <div className="flex flex-col gap-1">
          {/* A plain link: the browser downloads the JSON file (works before hydration). */}
          <a
            href={DATA_EXPORT_PATH}
            download
            className={buttonClassName({ variant: "secondary", className: "self-start" })}
            data-testid="download-my-data"
          >
            <Download aria-hidden="true" className="size-4" />
            {t("download")}
          </a>
          <p className="text-meta text-muted">{t("downloadHint")}</p>
        </div>
        <NextIntlClientProvider messages={pickSafetyMessages(messages, ["data"]) as never}>
          <DeleteAccount />
        </NextIntlClientProvider>
      </div>
    </section>
  );
}
