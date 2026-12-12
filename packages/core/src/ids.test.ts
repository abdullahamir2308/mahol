import { describe, expect, it } from "vitest";
import { uuidSchema } from "./ids";

describe("uuidSchema", () => {
  it("accepts a uuid", () => {
    expect(uuidSchema.safeParse("3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e").success).toBe(true);
  });
  it("rejects anything else", () => {
    expect(uuidSchema.safeParse("not-a-uuid").success).toBe(false);
    expect(uuidSchema.safeParse(42).success).toBe(false);
  });
});
