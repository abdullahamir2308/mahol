import { describe, expect, it } from "vitest";
import { config } from "zod";
import { disableZodJit } from "./zod-jitless";

describe("disableZodJit", () => {
  it("turns zod's JIT off through its shared global config", () => {
    disableZodJit();
    expect(config().jitless).toBe(true);
  });

  it("keeps settings already in the global config", () => {
    const target = { __zod_globalConfig: { locale: "x" } as Record<string, unknown> };
    disableZodJit(target);
    expect(target.__zod_globalConfig).toEqual({ locale: "x", jitless: true });
  });
});
