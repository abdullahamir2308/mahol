import { describe, expect, it } from "vitest";
import { BIO_MAX, profileEditSchema, profileErrorsFrom } from "./schema";

const CITY = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const valid = { firstName: "Sana", lastInitial: "k", cityId: CITY, locale: "ur", bio: "Hi!" };

describe("profileEditSchema", () => {
  it("cleans the basics and keeps the bio", () => {
    expect(profileEditSchema.parse(valid)).toEqual({
      firstName: "Sana",
      lastInitial: "K",
      cityId: CITY,
      locale: "ur",
      bio: "Hi!",
    });
  });

  it("treats a blank or missing bio as no bio", () => {
    expect(profileEditSchema.parse({ ...valid, bio: "   " }).bio).toBeNull();
    expect(profileEditSchema.parse({ ...valid, bio: undefined }).bio).toBeNull();
    expect(profileEditSchema.parse({ ...valid, bio: null }).bio).toBeNull();
  });

  it("limits the bio to what the database allows", () => {
    expect(profileEditSchema.safeParse({ ...valid, bio: "x".repeat(BIO_MAX) }).success).toBe(true);
    expect(profileEditSchema.safeParse({ ...valid, bio: "x".repeat(BIO_MAX + 1) }).success).toBe(
      false,
    );
  });

  it("has no gender: it is locked, so a crafted request cannot change it", () => {
    const parsed = profileEditSchema.parse({ ...valid, gender: "female", isAdult: false });
    expect(parsed).not.toHaveProperty("gender");
    expect(parsed).not.toHaveProperty("isAdult");
  });
});

describe("profileErrorsFrom", () => {
  it("returns a catalog code per field", () => {
    const result = profileEditSchema.safeParse({
      firstName: "",
      lastInitial: "",
      cityId: "",
      locale: "fr",
      bio: "x".repeat(BIO_MAX + 1),
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    const errors = profileErrorsFrom(result.error);
    expect(errors.firstName).toBe("first_name_required");
    expect(errors.lastInitial).toBe("last_initial_required");
    expect(errors.cityId).toBe("city_required");
    expect(errors.locale).toBe("language_required");
    expect(errors.bio).toBe("bio_too_long");
  });
});
