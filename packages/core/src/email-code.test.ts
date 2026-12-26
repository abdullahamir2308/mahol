import { describe, expect, it } from "vitest";
import { emailCodeRequestBodySchema, emailLimitSubject, onboardingSubmitSchema } from "./index";

describe("emailCodeRequestBodySchema", () => {
  const parse = (email: unknown, turnstileToken: unknown = "t") =>
    emailCodeRequestBodySchema.safeParse({ email, turnstileToken, locale: "ur" });

  it("trims and lowers the address, as Supabase Auth stores it", () => {
    expect(parse("  Sana.Khan+x@Gmail.com ").data?.email).toBe("sana.khan+x@gmail.com");
  });

  it.each(["", "sana", "sana@", "@gmail.com", "a b@gmail.com", `${"a".repeat(250)}@x.pk`, 3, null])(
    "refuses %j",
    (email) => {
      expect(parse(email).error?.issues[0]?.path).toEqual(["email"]);
    },
  );

  it("needs a Turnstile token", () => {
    expect(parse("sana@gmail.com", undefined).success).toBe(true);
    expect(parse("sana@gmail.com", "").success).toBe(false);
    expect(emailCodeRequestBodySchema.safeParse({ email: "sana@gmail.com" }).success).toBe(false);
  });
});

describe("emailLimitSubject", () => {
  it("counts every spelling of one Gmail mailbox together", () => {
    for (const spelling of [
      "sanakhan@gmail.com",
      "Sana.Khan@gmail.com",
      "s.a.n.a.khan+1@googlemail.com",
    ])
      expect(emailLimitSubject(spelling)).toBe("sanakhan@gmail.com");
  });
  it("leaves other addresses alone: there a dot or a plus can be another person", () => {
    expect(emailLimitSubject(" Sana.Khan+1@Yahoo.com")).toBe("sana.khan+1@yahoo.com");
  });
});

it("onboarding asks for 'I live in Pakistan', and only a ticked box passes", () => {
  for (const livesInPakistan of [false, undefined]) {
    const issues = onboardingSubmitSchema.safeParse({ livesInPakistan }).error?.issues;
    expect(issues?.find((i) => i.path[0] === "livesInPakistan")?.message).toBe("pakistan_required");
  }
});
