import { describe, expect, it } from "vitest";
import {
  CITY_REGIONS,
  cityKey,
  cleanCityName,
  groupCities,
  isCityRegion,
  isCityRequestName,
  searchCities,
  type CityEntry,
} from "./cities";
import { addCityInputSchema, cityRequestSchema } from "./cities-schemas";

const city = (
  en: string,
  ur: string,
  region: CityEntry["region"],
  aliases: string[] = [],
  focus = false,
): CityEntry => ({ id: en, slug: en.toLowerCase(), en, ur, region, aliases, focus });

const CITIES = [
  city("Rawalpindi", "راولپنڈی", "punjab", ["Pindi", "پنڈی"]),
  city("Dera Ismail Khan", "ڈیرہ اسماعیل خان", "khyber-pakhtunkhwa", ["D.I. Khan"]),
  city("Peshawar", "پشاور", "khyber-pakhtunkhwa", [], true),
  city("Pishin", "پشین", "balochistan"),
  city("Rahim Yar Khan", "رحیم یار خان", "punjab"),
  city("Quetta", "کوئٹہ", "balochistan"),
  city("Skardu", "سکردو", "gilgit-baltistan"),
  city("New Town", "نیا شہر", null),
];
const names = (query: string) => searchCities(CITIES, query).map((c) => c.en);

describe("searchCities", () => {
  it("finds a city by English, Urdu and other spellings", () => {
    expect(names("quet")).toEqual(["Quetta"]);
    expect(names("کوئٹہ")).toEqual(["Quetta"]);
    expect(names("pindi")).toEqual(["Rawalpindi"]);
    expect(names("پنڈی")).toEqual(["Rawalpindi"]);
  });

  it("doesn't care about dots, spaces, case or accents", () => {
    for (const q of ["D.I. Khan", "di khan", "DIKHAN", " d i  k"])
      expect(names(q)).toEqual(["Dera Ismail Khan"]);
    expect(names("Pésh")).toEqual(["Peshawar"]);
  });

  it("reads Urdu from an Arabic keyboard (different ye, kaf and he)", () => {
    expect(names("كوئٹه")).toEqual(["Quetta"]);
    expect(cityKey("راولپنڈي")).toBe(cityKey("راولپنڈی"));
    expect(cityKey("آزاد")).toBe(cityKey("ازاد"));
  });

  it("puts the start of a name first, then the start of a word, and focus cities first among equals", () => {
    expect(names("p")).toEqual(["Peshawar", "Pishin", "Rawalpindi"]);
    expect(names("khan")).toEqual(["Dera Ismail Khan", "Rahim Yar Khan"]);
    expect(names("yar khan")).toEqual(["Rahim Yar Khan"]);
  });

  it("an empty query or only signs gives everything, an unknown name nothing", () => {
    expect(names("")).toHaveLength(CITIES.length);
    expect(names(" . ")).toHaveLength(CITIES.length);
    expect(names("Atlantis")).toEqual([]);
  });
});

describe("groupCities", () => {
  it("focus first, then the regions in order, each city once, cities without a region last", () => {
    const groups = groupCities(CITIES, "en");
    expect(groups.map((g) => [g.key, g.cities.map((c) => c.en)])).toEqual([
      ["focus", ["Peshawar"]],
      ["punjab", ["Rahim Yar Khan", "Rawalpindi"]],
      ["khyber-pakhtunkhwa", ["Dera Ismail Khan"]],
      ["balochistan", ["Pishin", "Quetta"]],
      ["gilgit-baltistan", ["Skardu"]],
      ["other", ["New Town"]],
    ]);
  });

  it("sorts by the names people read", () => {
    const punjab = groupCities(CITIES, "ur").find((g) => g.key === "punjab");
    expect(punjab?.cities.map((c) => c.en)).toEqual(["Rawalpindi", "Rahim Yar Khan"]);
  });

  it("knows its regions", () => {
    expect(CITY_REGIONS.every(isCityRegion)).toBe(true);
    expect(isCityRegion("elsewhere")).toBe(false);
  });
});

describe("city requests", () => {
  it.each([
    "Kot Diji",
    "کوٹ ڈیجی",
    "Chak 47 GB",
    "Chak No. 123 EB",
    "Chak No. 123/EB",
    "چک ۱۲۳/ای بی",
    "Thari Mirwah (Khairpur)",
  ])("accepts %s", (name) => expect(isCityRequestName(name)).toBe(true));
  it.each([
    "",
    "a",
    "...",
    "<b>x</b>",
    "a@b.pk",
    "0300 1234567",
    "۰۳۰۰ ۱۲۳۴",
    "x".repeat(61),
    "a\u0000b",
    "Kot/Diji",
    "Chak 45/12",
    "Chak EB/123",
    "Chak 123//EB",
    "Chak 123/ EB",
    "Chak 123 /EB",
    "Chak 123/",
    "/EB",
    "Chak 123/۴",
    "Kot\u200BDiji",
    "\u202EKot Diji",
    "Kot\u2066Diji",
  ])("refuses %j", (name) => expect(isCityRequestName(name)).toBe(false));
  it("cleans up the name and wants a listed city", () => {
    const nearestCityId = "11111111-1111-4111-8111-111111111111";
    expect(cleanCityName("  Kot \n Diji ")).toBe("Kot Diji");
    expect(cityRequestSchema.parse({ name: " Kot  Diji ", nearestCityId }).name).toBe("Kot Diji");
    expect(cityRequestSchema.safeParse({ name: "Kot Diji", nearestCityId: "lahore" }).success).toBe(
      false,
    );
  });
});

describe("addCityInputSchema", () => {
  const base = {
    nameEn: "Kot Diji",
    nameUr: "کوٹ ڈیجی",
    region: "sindh",
    aliases: "",
    requestKey: null,
  };
  it("splits the other spellings at commas, also Urdu ones", () => {
    expect(
      addCityInputSchema.parse({ ...base, aliases: "Kotdiji, KD ، کوٹ,, KD" }).aliases,
    ).toEqual(["Kotdiji", "KD", "کوٹ"]);
  });
  it.each([
    [{ nameEn: "کوٹ" }, "name_en"],
    [{ nameUr: "Kot Diji" }, "name_ur"],
    [{ region: "elsewhere" }, "region"],
    [{ aliases: "<i>" }, "aliases"],
    [{ aliases: Array.from({ length: 13 }, (_, i) => `a${i}`).join(",") }, "aliases"],
  ])("refuses %j", (patch, code) => {
    const result = addCityInputSchema.safeParse({ ...base, ...patch });
    expect(result.error?.issues[0]?.message).toBe(code);
  });
});
