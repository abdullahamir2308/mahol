import type { Locale } from "./index";
import type en from "../messages/en.json";

/** Shape of every catalog. `en` is the source of truth; `ur` must have exactly the same keys (tested). */
export type Messages = typeof en;
export type Namespace = keyof Messages;

const loaders: Record<Locale, () => Promise<{ default: Messages }>> = {
  en: () => import("../messages/en.json"),
  ur: () => import("../messages/ur.json"),
};

export async function loadMessages(locale: Locale): Promise<Messages> {
  return (await loaders[locale]()).default;
}
