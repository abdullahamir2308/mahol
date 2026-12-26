import { describe, expect, it } from "vitest";
import {
  accountGateRoute,
  consentSchema,
  firstErrorByField,
  legalVersionSchema,
  onboardingSubmitSchema,
  type OnboardingSubmitInput,
} from "./index";

const CITY = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const I = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
  "33333333-3333-4333-8333-333333333333",
];
const onboarding: OnboardingSubmitInput = {
  firstName: "Sana",
  lastInitial: "k",
  gender: "female",
  isAdult: true,
  cityId: CITY,
  interestIds: I,
  locale: "en",
  livesInPakistan: true,
  termsAccepted: true,
  legalVersion: "draft-1",
};

describe("legalVersionSchema", () => {
  it.each(["draft-1", "2027-01", "v1.2", "a"])("accepts %j", (v) => {
    expect(legalVersionSchema.safeParse(v).success).toBe(true);
  });
  it.each(["", "Draft-1", "-x", "a b", "x".repeat(33), "../x", 3, null, undefined])(
    "rejects %j",
    (v) => {
      const result = legalVersionSchema.safeParse(v);
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.issues[0]?.message).toBe("terms_outdated");
    },
  );
});

describe("consentSchema", () => {
  it("needs the box ticked, a version and a language", () => {
    expect(
      consentSchema.safeParse({ accepted: true, version: "draft-1", locale: "ur" }).success,
    ).toBe(true);
    const unticked = consentSchema.safeParse({ accepted: false, version: "draft-1", locale: "en" });
    expect(unticked.success).toBe(false);
    if (!unticked.success)
      expect(firstErrorByField(unticked.error).accepted).toBe("terms_required");
    expect(consentSchema.safeParse({ version: "draft-1", locale: "en" }).success).toBe(false);
    expect(
      consentSchema.safeParse({ accepted: true, version: "bad version", locale: "en" }).success,
    ).toBe(false);
    expect(
      consentSchema.safeParse({ accepted: true, version: "draft-1", locale: "fr" }).success,
    ).toBe(false);
  });
});

describe("onboardingSubmitSchema", () => {
  it("accepts a complete form with the box ticked", () => {
    const parsed = onboardingSubmitSchema.parse(onboarding);
    expect(parsed.lastInitial).toBe("K");
    expect(parsed.legalVersion).toBe("draft-1");
  });
  it.each([false, undefined, "true", 1])("refuses terms accepted = %j", (value) => {
    const result = onboardingSubmitSchema.safeParse({ ...onboarding, termsAccepted: value });
    expect(result.success).toBe(false);
    if (!result.success)
      expect(firstErrorByField(result.error).termsAccepted).toBe("terms_required");
  });
  it("refuses a missing or malformed version", () => {
    const missing = onboardingSubmitSchema.safeParse({ ...onboarding, legalVersion: undefined });
    expect(missing.success).toBe(false);
    if (!missing.success)
      expect(firstErrorByField(missing.error).legalVersion).toBe("terms_outdated");
    expect(onboardingSubmitSchema.safeParse({ ...onboarding, legalVersion: "X Y" }).success).toBe(
      false,
    );
  });
  it("still reports the other fields first-error-by-field", () => {
    const result = onboardingSubmitSchema.safeParse({
      ...onboarding,
      firstName: "",
      termsAccepted: false,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const errors = firstErrorByField(result.error);
      expect(errors.firstName).toBe("first_name_required");
      expect(errors.termsAccepted).toBe("terms_required");
    }
  });
});

describe("accountGateRoute", () => {
  it("lets only active people who accepted the current version through", () => {
    expect(accountGateRoute({ status: "active", legalAccepted: true })).toBe("ok");
    expect(accountGateRoute({ status: "active", legalAccepted: false })).toBe("consent");
  });
  it("shows suspended and banned people their screen, even when they accepted", () => {
    for (const status of ["suspended", "banned"])
      for (const legalAccepted of [true, false])
        expect(accountGateRoute({ status, legalAccepted })).toBe("account-status");
  });
  it("sends deleted accounts to the deleted page", () => {
    expect(accountGateRoute({ status: "deleted", legalAccepted: true })).toBe("account-deleted");
  });
  it("fails closed on anything it doesn't know", () => {
    expect(accountGateRoute({ status: "", legalAccepted: true })).toBe("account-status");
    expect(accountGateRoute({ status: "paused", legalAccepted: true })).toBe("account-status");
  });
});
