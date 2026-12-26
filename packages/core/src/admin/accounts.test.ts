import { describe, expect, it } from "vitest";
import {
  addEmailInvitesInputSchema,
  adminEmailSchema,
  liftEmailBlockInputSchema,
  signupLimitsFromForm,
  signupLimitsInputSchema,
  splitEmails,
} from "./accounts";
import { moderateReportInputSchema, userSearchSchema, userStatusInputSchema } from "./moderation";

const ID = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

describe("addresses", () => {
  it("accepts and lowers a full address, refuses anything else", () => {
    expect(adminEmailSchema.parse("  Ali.Khan+x@Gmail.com ")).toBe("ali.khan+x@gmail.com");
    for (const bad of ["", "ali", "ali@gmail", "a b@c.pk", "a@b@c.pk", `${"x".repeat(250)}@a.pk`])
      expect(adminEmailSchema.safeParse(bad).success, bad).toBe(false);
  });

  it("splits a pasted list, once each, and keeps typing mistakes for the answer", () => {
    expect(splitEmails('A@b.pk, c@d.pk;\n<a@b.pk>\r\n  "e@f.pk"\tnot-an-address، g@h.pk')).toEqual([
      "a@b.pk",
      "c@d.pk",
      "e@f.pk",
      "not-an-address",
      "g@h.pk",
    ]);
    expect(splitEmails(" \n ,; ")).toEqual([]);
  });

  it("takes off what copying leaves behind, and keeps look-alike letters for the answer", () => {
    const pasted =
      "\u202Aa@b.pk\u202C\u00A0c\u200B@d.pk\n<mailto:E@f.pk?subject=Hi>;\uFEFFMAILTO:g+1@h.pk\u2069";
    expect(splitEmails(pasted)).toEqual(["a@b.pk", "c@d.pk", "e@f.pk", "g+1@h.pk"]);
    // A Cyrillic "a" and the Kelvin sign, which toLowerCase() would turn into a plain "k".
    expect(splitEmails("s\u0430na@b.pk \u212Aarim@b.pk")).toEqual([
      "s\u0430na@b.pk",
      "\u212Aarim@b.pk",
    ]);

    expect(adminEmailSchema.parse("\u200Emailto:Ali@b.pk\u00A0")).toBe("ali@b.pk");
    for (const bad of ["s\u0430na@b.pk", "\u212Aarim@b.pk", "a@b.p\uFF4B", "mailto:"])
      expect(adminEmailSchema.safeParse(bad).error?.issues[0]?.message, bad).toBe("invalid_email");
  });

  it("takes the address out of a pasted contact", () => {
    expect(adminEmailSchema.parse("Ali Khan<Ali@x.pk>")).toBe("ali@x.pk");
    expect(adminEmailSchema.parse('"Khan, Ali" <mailto:ali@x.pk?subject=hi>')).toBe("ali@x.pk");
    expect(adminEmailSchema.parse("O'Neil@x.ie")).toBe("o'neil@x.ie");
    for (const bad of [
      "khan<ali@x.pk",
      "ali@x.pk>",
      "<a@x.pk><b@x.pk>",
      '"ali"@x.pk',
      "'ali@x.pk'",
      "ali@x'y.pk",
      "ali[at]@x.pk",
      "(ali)@x.pk",
      "`ali`@x.pk",
      "<>",
    ])
      expect(adminEmailSchema.safeParse(bad).success, bad).toBe(false);

    expect(splitEmails("Ali Khan<ali@x.pk>")).toEqual(["ali@x.pk"]);
    expect(
      splitEmails(
        '"Khan, Ali" <ali@x.pk>, Sana B. <SANA@x.pk>; c@x.pk Omar <omar@x.pk>\nzara@x.pk,علی <e@x.pk>\nhello\nHina<hina@x.pk>',
      ),
    ).toEqual([
      "ali@x.pk",
      "sana@x.pk",
      "c@x.pk",
      "omar@x.pk",
      "zara@x.pk",
      "e@x.pk",
      "hello",
      "hina@x.pk",
    ]);
    // Half a bracket stays visible in the answer instead of being guessed.
    expect(splitEmails("Khan<ali@x.pk")).toEqual(["khan<ali@x.pk"]);
  });

  it("takes 1 to 200 invites at a time", () => {
    const of = (n: number) =>
      addEmailInvitesInputSchema.safeParse({ emails: Array(n).fill("a@b.pk") }).success;
    expect([of(0), of(1), of(200), of(201)]).toEqual([false, true, true, false]);
  });

  it("keeps addresses and numbers out of the reason for lifting a block", () => {
    const reason = (value: string) =>
      liftEmailBlockInputSchema.safeParse({ email: "a@b.pk", reason: value });
    expect(reason(" mix-up ").data?.reason).toBe("mix-up");
    expect(reason("").data?.reason).toBeNull();
    expect(liftEmailBlockInputSchema.parse({ email: "a@b.pk" }).reason ?? null).toBeNull();
    for (const bad of ["was a@b.pk", "call 0300 1234567", "۰۳۰۰۱۲۳۴۵۶۷"])
      expect(reason(bad).error?.issues[0]?.message, bad).toBe("reason_has_contact");
  });
});

describe("limits on new accounts", () => {
  const check = (total: number, email: number, connection = 20) =>
    signupLimitsInputSchema.safeParse({ total, email, connection });

  it("the e-mail limit must be lower than the total, except when the total is 0", () => {
    expect(check(100, 40).success).toBe(true);
    expect(check(1, 0).success).toBe(true);
    expect(check(0, 40).success).toBe(true);
    for (const [total, email] of [
      [40, 40],
      [10, 40],
      [1, 1],
    ] as const)
      expect(check(total, email).error?.issues).toMatchObject([
        { path: ["email"], message: "email_limit_not_lower" },
      ]);
  });

  it("keeps to the ranges of the database", () => {
    expect(check(5001, 40).success).toBe(false);
    expect(check(100, -1).success).toBe(false);
    expect(check(100, 40, 0).success).toBe(false);
    expect(check(100, 1.5).success).toBe(false);
  });

  it("reads the form, Urdu digits included; anything else is refused", () => {
    expect(signupLimitsFromForm({ total: " 100 ", email: "۴۰", connection: "٢٠" })).toEqual({
      total: 100,
      email: 40,
      connection: 20,
    });
    const bad = signupLimitsFromForm({ total: "", email: "4e1", connection: "-5" });
    expect(Object.values(bad).every(Number.isNaN)).toBe(true);
    expect(signupLimitsInputSchema.safeParse(bad).success).toBe(false);
  });
});

describe("linked accounts and the people search", () => {
  it("other accounts only go with a ban", () => {
    const status = (s: string, linkedIds?: string[]) =>
      userStatusInputSchema.safeParse({
        userId: ID,
        status: s,
        ...(linkedIds ? { linkedIds } : {}),
      }).success;
    expect([status("banned", [ID2]), status("banned")]).toEqual([true, true]);
    expect([status("suspended", [ID2]), status("banned", []), status("banned", ["x"])]).toEqual([
      false,
      false,
      false,
    ]);
    const report = (action: string) =>
      moderateReportInputSchema.safeParse({
        reportId: ID,
        action,
        linked: { userId: ID, linkedIds: [ID2] },
      }).success;
    expect([report("ban"), report("warn")]).toEqual([true, false]);
  });

  it("reads a list of ids and drops a broken one", () => {
    expect(userSearchSchema.parse({ ids: `${ID},${ID2}` }).ids).toEqual([ID, ID2]);
    for (const ids of ["", "a@b.pk", `${ID},x`, Array(21).fill(ID).join(",")])
      expect(userSearchSchema.parse({ ids }).ids).toBeUndefined();
  });
});
