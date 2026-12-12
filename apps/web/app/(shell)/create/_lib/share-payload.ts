import { planPath, siteOrigin } from "@/app/p/[id]/_lib/origin";
import { whatsappHref } from "@/app/p/[id]/_lib/share";
import { getWhenFormatter } from "@/app/p/[id]/_lib/when";
import { getTranslations } from "next-intl/server";

/** What the share sheet after publishing needs: the link, and the message WhatsApp carries. */
export interface SharePayload {
  url: string;
  title: string;
  message: string;
  whatsappHref: string;
}

/** The same message the plan page's own share buttons send, in the viewer's language. */
export async function buildSharePayload(
  planId: string,
  title: string,
  startsAt: string,
): Promise<SharePayload> {
  const [origin, when, share, brand] = await Promise.all([
    siteOrigin(),
    getWhenFormatter(),
    getTranslations("share"),
    getTranslations("brand"),
  ]);
  const url = `${origin}${planPath(planId)}`;
  const message = share("message", {
    title,
    when: when.when(new Date(startsAt)),
    brand: brand("name"),
    url,
  });
  return { url, title, message, whatsappHref: whatsappHref(message) };
}
