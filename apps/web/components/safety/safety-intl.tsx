import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import type { ReactNode } from "react";

type Messages = Awaited<ReturnType<typeof getMessages>>;
export type SafetySection = "report" | "block" | "menu" | "blocked" | "visibility" | "data";

/** Just the catalog parts the safety islands need: `ui` (sheets) and the chosen `safety.*` sections. */
export function pickSafetyMessages(
  messages: Messages,
  sections: readonly SafetySection[],
  extra?: { share?: boolean; verify?: boolean },
): Record<string, unknown> {
  const safety = (messages as { safety: Record<SafetySection, unknown> }).safety;
  const out: Record<string, unknown> = {
    ui: (messages as { ui: unknown }).ui,
    safety: Object.fromEntries(sections.map((s) => [s, safety[s]])),
  };
  if (extra?.share)
    out.share = { family: (messages as { share: { family: unknown } }).share.family };
  if (extra?.verify) out.verify = (messages as { verify: unknown }).verify;
  return out;
}

/**
 * Server wrapper for report/block islands: provides the `ui` namespace and only the `safety.*`
 * sections they use, so a page's payload stays small. Wrap any ReportButton / BlockButton /
 * SafetyMenu that sits outside a provider that already has these namespaces.
 */
export async function SafetyIntl({
  children,
  sections = ["report", "block", "menu"],
  share = false,
}: {
  children: ReactNode;
  sections?: readonly SafetySection[];
  share?: boolean;
}) {
  const messages = await getMessages();
  return (
    <NextIntlClientProvider messages={pickSafetyMessages(messages, sections, { share }) as never}>
      {children}
    </NextIntlClientProvider>
  );
}
