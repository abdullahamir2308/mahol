import { expect, it } from "vitest";
import { authSiteUrl } from "./auth-request";

it("the redirect address is the site's own, or a loopback address where there is none", () => {
  expect(authSiteUrl("https://mahol.example/")).toBe("https://mahol.example");
  for (const local of ["", "not a url", "http://localhost:3100"]) {
    expect(authSiteUrl(local)).toBe("http://127.0.0.1:3000");
  }
});
