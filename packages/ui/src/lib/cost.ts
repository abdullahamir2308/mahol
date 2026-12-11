/** Cost splitting in whole PKR (design.md 2.6: no decimals). */

export type CostSplitResult =
  | { kind: "free" }
  | { kind: "invalid" }
  | { kind: "split"; total: number; people: number; perPerson: number; roundedUp: boolean };

/**
 * Splits `total` PKR between `people`. The per-person share is rounded UP to the next rupee so the
 * host never pays the difference; `roundedUp` tells the UI to say so.
 */
export function splitCost(total: number, people: number): CostSplitResult {
  if (!Number.isFinite(total) || total < 0) return { kind: "invalid" };
  const whole = Math.round(total);
  if (whole === 0) return { kind: "free" };
  if (!Number.isInteger(people) || people < 1) return { kind: "invalid" };
  const perPerson = Math.ceil(whole / people);
  return {
    kind: "split",
    total: whole,
    people,
    perPerson,
    roundedUp: perPerson * people !== whole,
  };
}

/** Parses a user-typed amount ("5,000", "٥٠٠٠", "Rs 500") into whole rupees, or null when empty/invalid. */
export function parseRupees(input: string): number | null {
  const ascii = input
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
  const digits = ascii.replace(/\D/g, "");
  if (!digits) return null;
  const n = Number(digits);
  return Number.isSafeInteger(n) ? n : null;
}
