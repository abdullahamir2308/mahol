import type { Audience, AvatarPerson } from "../index";

/** Fixed clock so dates in stories, tests and screenshots never change. */
export const FIXED_NOW = new Date("2026-12-15T09:00:00.000Z");

/** Sunday 20 Dec 2026, 18:00 in Karachi (13:00 UTC). */
export const STARTS_AT = "2026-12-20T13:00:00.000Z";

export const peopleEn: AvatarPerson[] = [
  { id: "1", name: "Maryam" },
  { id: "2", name: "Ali" },
  { id: "3", name: "Sana" },
  { id: "4", name: "Hamza" },
  { id: "5", name: "Ayesha" },
  { id: "6", name: "Bilal" },
];

export const peopleUr: AvatarPerson[] = [
  { id: "1", name: "مریم" },
  { id: "2", name: "علی" },
  { id: "3", name: "ثناء" },
  { id: "4", name: "حمزہ" },
  { id: "5", name: "عائشہ" },
  { id: "6", name: "بلال" },
];

export interface PlanFixture {
  title: string;
  startsAt: string;
  area: string;
  city: string;
  categoryLabel: string;
  audience: Audience;
  filled: number;
  capacity: number;
  costPerPerson: number;
  going: AvatarPerson[];
  href: string;
}

export const planEn: PlanFixture = {
  title: "Sunday cycling along the Margalla foothills",
  startsAt: STARTS_AT,
  area: "F-9 Park",
  city: "Islamabad",
  categoryLabel: "Sports",
  audience: "open",
  filled: 7,
  capacity: 10,
  costPerPerson: 500,
  going: peopleEn.slice(0, 5),
  href: "/p/demo",
};

export const planUr: PlanFixture = {
  title: "اتوار کو مارگلہ کے دامن میں سائیکلنگ",
  startsAt: STARTS_AT,
  area: "ایف نائن پارک",
  city: "اسلام آباد",
  categoryLabel: "کھیل",
  audience: "family",
  filled: 7,
  capacity: 10,
  costPerPerson: 500,
  going: peopleUr.slice(0, 5),
  href: "/p/demo",
};

export const longEn =
  "Saturday sunrise hike, breakfast at the dhaba afterwards and a long chat about books, films and everything in between for first-timers";
export const longUr =
  "ہفتے کی صبح طلوعِ آفتاب کے وقت پیدل سفر، اس کے بعد ڈھابے پر ناشتہ، اور کتابوں، فلموں اور ہر موضوع پر لمبی بات چیت، نئے آنے والوں کے لیے";
export const longWord =
  "Supercalifragilisticexpialidocious_and_an_unbroken_very_long_token_without_any_spaces";

/** Neutral placeholder "photo" (a sand block). Stories never use real or invented imagery. */
export const PLACEHOLDER_IMAGE =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#EFE9DF"/></svg>`,
  );

/**
 * A neutral 4:3 placeholder "photo" for v2 cover stories: a flat colour block with soft bands, so the overlays and
 * fade can be judged without real or invented imagery.
 */
export function placeholderCover(
  fill = "#C9BBA6",
  band = "#B5A68F",
): {
  src: string;
  width: number;
  height: number;
} {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600"><rect width="800" height="600" fill="${fill}"/><rect y="380" width="800" height="220" fill="${band}"/><circle cx="600" cy="170" r="70" fill="${band}"/></svg>`;
  return {
    src: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
    width: 800,
    height: 600,
  };
}

/** A source that always fails to load (error state stories). */
export const BROKEN_COVER = { src: "data:image/png;base64,broken", width: 800, height: 600 };

export const libraryFixture = [1, 2, 3, 4, 5].map((n) => ({
  id: `sports/${n}`,
  image: placeholderCover(
    ["#C9BBA6", "#A9B8A2", "#B9A9B3", "#A7B7BF", "#C2B08F"][n - 1],
    ["#B5A68F", "#93A48C", "#A3939D", "#91A3AB", "#AE9B77"][n - 1],
  ),
  color: "#C9BBA6",
  alt: `Sports photo ${n}`,
}));
