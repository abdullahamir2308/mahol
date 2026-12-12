import { TIME_ZONE } from "@mahol/i18n";

/** Unicode isolates keep a left-to-right run ("6:00 PM") intact inside right-to-left Urdu text. */
const LRI = "⁦";
const PDI = "⁩";
export const isolateLtr = (text: string) => `${LRI}${text}${PDI}`;

/** True when both instants fall on the same Karachi calendar day. */
export function sameKarachiDay(a: Date, b: Date): boolean {
  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TIME_ZONE });
  return day(a) === day(b);
}
