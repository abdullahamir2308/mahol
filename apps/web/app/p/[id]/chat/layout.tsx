import { pickMessages } from "@mahol/i18n";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import type { ReactNode } from "react";

/**
 * The plan layout above gives client components the `ui` strings; the chat room's client components
 * also need the `chat` namespace (and nothing else, to keep the page payload small).
 */
export default async function ChatLayout({ children }: { children: ReactNode }) {
  const messages = await getMessages();
  return (
    <NextIntlClientProvider messages={pickMessages(messages, ["ui", "chat"])}>
      {children}
    </NextIntlClientProvider>
  );
}
