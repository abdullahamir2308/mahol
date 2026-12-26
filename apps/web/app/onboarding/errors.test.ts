import en from "@mahol/i18n/messages/en.json";
import ur from "@mahol/i18n/messages/ur.json";
import { describe, expect, it } from "vitest";
import { ONBOARDING_ERROR_CODES, onboardingErrorsFromDb, toOnboardingErrors } from "./errors";

describe("toOnboardingErrors", () => {
  it("keeps known codes", () => {
    expect(toOnboardingErrors({ firstName: "first_name_required", isAdult: "under_18" })).toEqual({
      firstName: "first_name_required",
      isAdult: "under_18",
    });
  });

  it("maps unknown codes to a field default", () => {
    expect(
      toOnboardingErrors({
        interestIds: "Invalid UUID",
        cityId: "x",
        other: "y",
        gender: undefined,
      }),
    ).toEqual({ interestIds: "interests_min", cityId: "city_required", other: "save_failed" });
  });

  it("keys the terms errors at the box, whichever schema field raised them", () => {
    expect(toOnboardingErrors({ termsAccepted: "terms_required" })).toEqual({
      termsAccepted: "terms_required",
    });
    expect(toOnboardingErrors({ termsAccepted: "Invalid input: expected true" })).toEqual({
      termsAccepted: "terms_required",
    });
    expect(toOnboardingErrors({ legalVersion: "terms_outdated" })).toEqual({
      termsAccepted: "terms_outdated",
    });
    expect(toOnboardingErrors({ legalVersion: "Invalid" })).toEqual({
      termsAccepted: "terms_outdated",
    });
  });

  it("maps the database's outdated-version error to the box", () => {
    expect(onboardingErrorsFromDb("legal_version_outdated", null)).toEqual({
      termsAccepted: "terms_outdated",
    });
  });

  it("every code has an English and Urdu message", () => {
    for (const code of ONBOARDING_ERROR_CODES) {
      expect(en.onboarding.errors[code], code).toBeTruthy();
      expect(ur.onboarding.errors[code], code).toMatch(/[؀-ۿ]/);
    }
  });
});
