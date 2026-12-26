/**
 * The city list (Phase 2.6, R7): grouping and search, shared by the picker and its tests. No zod here, so the
 * picker's chunk stays small; the schemas are in cities-schemas.ts.
 */

/** Groups in the order the picker shows them. The same values as the check on `cities.region`. */
export const CITY_REGIONS = [
  "islamabad",
  "punjab",
  "sindh",
  "khyber-pakhtunkhwa",
  "balochistan",
  "azad-kashmir",
  "gilgit-baltistan",
] as const;
export type CityRegion = (typeof CITY_REGIONS)[number];

export function isCityRegion(value: unknown): value is CityRegion {
  return (CITY_REGIONS as readonly unknown[]).includes(value);
}

/** One open city, as GET /api/cities sends it. Names in both languages, because people search in both. */
export interface CityEntry {
  id: string;
  slug: string;
  en: string;
  ur: string;
  /** Null for a city that was added without one. */
  region: CityRegion | null;
  /** Other spellings ("Pindi", "D.I. Khan"). */
  aliases: string[];
  focus: boolean;
}

const SAME_LETTER: Record<string, string> = {
  ي: "ی",
  ى: "ی",
  ك: "ک",
  ة: "ہ",
  ه: "ہ",
  ھ: "ہ",
  أ: "ا",
  إ: "ا",
  آ: "ا",
};

/**
 * What two spellings have in common: lower case, no accents, spaces, dots or vowel marks, and one form for the
 * Urdu letters that keyboards write differently. "D.I. Khan" and "di khan" are the same.
 */
export function cityKey(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[يىكةهھأإآ]/g, (letter) => SAME_LETTER[letter] ?? letter)
    .normalize("NFD")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/** Where a query starts a word: "yar" finds "Rahim Yar Khan" before "Khyar". */
function startsAWord(name: string, key: string): boolean {
  const words = name.split(/[\s.-]+/).filter(Boolean);
  return words.some((_, i) => i > 0 && cityKey(words.slice(i).join("")).startsWith(key));
}

/** 0 best .. 3, or null when the city doesn't match. */
function rank(city: CityEntry, key: string): number | null {
  const names = [city.en, city.ur];
  if (names.some((name) => cityKey(name).startsWith(key))) return 0;
  if (city.aliases.some((alias) => cityKey(alias).startsWith(key))) return 1;
  if ([...names, ...city.aliases].some((name) => startsAWord(name, key))) return 2;
  if (names.some((name) => cityKey(name).includes(key))) return 3;
  return null;
}

/** Cities that match, best first and focus cities first among equals. An empty query matches everything. */
export function searchCities(cities: readonly CityEntry[], query: string): CityEntry[] {
  const key = cityKey(query);
  if (key === "") return [...cities];
  return cities
    .flatMap((city) => {
      const score = rank(city, key);
      return score === null ? [] : [{ city, score }];
    })
    .sort((a, b) => a.score - b.score || Number(b.city.focus) - Number(a.city.focus))
    .map((match) => match.city);
}

export interface CityGroup {
  /** `focus` comes first, `other` (no region) last. */
  key: "focus" | CityRegion | "other";
  cities: CityEntry[];
}

/** The list without a search: focus cities, then by province or region, each sorted by name. A city shows once. */
export function groupCities(cities: readonly CityEntry[], locale: "en" | "ur"): CityGroup[] {
  const collator = new Intl.Collator(locale);
  const sorted = [...cities].sort((a, b) => collator.compare(a[locale], b[locale]));
  const rest = sorted.filter((city) => !city.focus);
  const groups: CityGroup[] = [
    { key: "focus", cities: sorted.filter((city) => city.focus) },
    ...CITY_REGIONS.map((key) => ({ key, cities: rest.filter((city) => city.region === key) })),
    { key: "other", cities: rest.filter((city) => city.region === null) },
  ];
  return groups.filter((group) => group.cities.length > 0);
}

export const CITY_REQUEST_NAME_MAX = 60;

/** Characters nobody sees: zero-width ones, and those that turn the text direction around. */
export const HIDDEN_CHARACTERS = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069]/;

/**
 * The same rules as the checks on `city_requests.name`: a short name, no markup, no phone number. A "/" only
 * between a number and a letter ("Chak No. 123/EB").
 */
export function isCityRequestName(name: string): boolean {
  const length = [...name].length;
  return (
    length >= 2 &&
    length <= CITY_REQUEST_NAME_MAX &&
    !/[\p{Cc}<>@#$%^&*_=+|\\:;"!?{}~`]/u.test(name) &&
    !/(?<!\p{Nd})\/|\/(?!\p{L})/u.test(name) &&
    !HIDDEN_CHARACTERS.test(name) &&
    !/(\p{Nd}\P{Nd}*){6}/u.test(name) &&
    cityKey(name) !== ""
  );
}

export function cleanCityName(name: string): string {
  return name.normalize("NFC").trim().replace(/\s+/g, " ");
}
