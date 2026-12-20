import { ageParts } from "@mahol/core";

export interface AgeText {
  /** Key inside `admin.common`. */
  key: "age.minutes" | "age.hours" | "age.days";
  values: { days: number; hours: number; minutes: number };
}

/** "12 min", "5 h 20 min" or "2 d 3 h": the biggest useful unit, as a catalog key plus its values. */
export function ageText(durationMs: number): AgeText {
  const values = ageParts(durationMs);
  if (values.days > 0) return { key: "age.days", values };
  if (values.hours > 0) return { key: "age.hours", values };
  return { key: "age.minutes", values };
}
