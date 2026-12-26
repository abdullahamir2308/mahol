import { describe, expect, it } from "vitest";
import { canAccessSection } from "./roles";
import { addFilterWordInputSchema, filterWordSchema } from "./words";

describe("words of the chat filter", () => {
  it("stores small letters and single spaces, in any script", () => {
    expect(filterWordSchema.parse("  Sugar \n DADDY ")).toBe("sugar daddy");
    expect(filterWordSchema.parse(" رشتہ ")).toBe("رشتہ");
  });

  it("refuses what could never match or doesn't fit", () => {
    for (const bad of ["", " a ", "!!", "x".repeat(65), "send\u200Bpics", "a\u0000b"])
      expect(filterWordSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    expect(addFilterWordInputSchema.safeParse({ word: "ok", is_active: true }).success).toBe(false);
  });

  it("is for moderators and admins", () => {
    expect(
      ["user", "ambassador", "moderator", "admin"].map((r) => canAccessSection(r, "words")),
    ).toEqual([false, false, true, true]);
  });
});
