/** Small display helpers for the admin pages (names, ids). Pure. */

export interface NameParts {
  first_name: string | null;
  last_initial: string | null;
}

/** "Ayesha K." from the profile columns, or null when neither is set. */
export function personName(person: NameParts | null | undefined): string | null {
  if (!person) return null;
  const first = person.first_name?.trim() ?? "";
  const initial = person.last_initial?.trim() ?? "";
  if (first === "" && initial === "") return null;
  return initial === "" ? first : `${first} ${initial}.`.trim();
}

/** The first 8 characters of an id: enough to tell rows apart in a list and to quote in a note. */
export function shortId(id: string | null | undefined): string {
  return id ? id.slice(0, 8) : "";
}

/** Splits `items` into groups of at most `size`. */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Distinct, non-empty values, in first-seen order. */
export function distinct(values: readonly (string | null | undefined)[]): string[] {
  return [...new Set(values.filter((v): v is string => typeof v === "string" && v !== ""))];
}

/** A page of results needs one extra row to know whether another page exists. */
export function pageOf<T>(rows: readonly T[], size: number): { items: T[]; hasMore: boolean } {
  return { items: rows.slice(0, size), hasMore: rows.length > size };
}

/** The current time in ms. A function of its own so pages read the clock in one place (and tests can fake it). */
export function nowMs(): number {
  return Date.now();
}
