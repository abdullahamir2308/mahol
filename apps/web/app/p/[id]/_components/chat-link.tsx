import { buttonClassName } from "@mahol/ui";
import { MessageCircle } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

/** "Open chat": shown on the plan page to the host and approved members (the chat page checks again). */
export async function ChatLink({ planId }: { planId: string }) {
  const t = await getTranslations("chat");
  return (
    <Link
      href={`/p/${planId}/chat`}
      className={buttonClassName({ variant: "secondary", className: "self-start" })}
    >
      <MessageCircle aria-hidden="true" className="size-5" />
      {t("open")}
    </Link>
  );
}
