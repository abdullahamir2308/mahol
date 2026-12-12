import { describe, expect, it } from "vitest";
import { supabaseCoverPatterns } from "./remote-patterns";

describe("supabaseCoverPatterns", () => {
  it("allows only the plan-covers public path on the configured Supabase host", () => {
    expect(supabaseCoverPatterns("https://abc.supabase.co")).toEqual([
      {
        protocol: "https",
        hostname: "abc.supabase.co",
        port: "",
        pathname: "/storage/v1/object/public/plan-covers/**",
      },
    ]);
    expect(supabaseCoverPatterns("http://127.0.0.1:54321")[0]).toMatchObject({
      protocol: "http",
      port: "54321",
    });
  });

  it("is empty without a valid URL", () => {
    expect(supabaseCoverPatterns("")).toEqual([]);
    expect(supabaseCoverPatterns("not a url")).toEqual([]);
  });
});
