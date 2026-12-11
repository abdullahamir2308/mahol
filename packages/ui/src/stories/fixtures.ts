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
  hostFirstName: string;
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
  hostFirstName: "Maryam",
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
  hostFirstName: "مریم",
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
