import { afterEach, describe, expect, it, vi } from "vitest";
import { version } from "../../../package.json";
import { buildHealth, resolveCommit } from "./health";
import { GET, dynamic } from "./route";

describe("resolveCommit", () => {
  it("prefers the Vercel SHA", () => {
    expect(resolveCommit({ VERCEL_GIT_COMMIT_SHA: "vercelsha", GIT_COMMIT_SHA: "othersha" })).toBe(
      "vercelsha",
    );
  });

  it("falls back to GIT_COMMIT_SHA", () => {
    expect(resolveCommit({ GIT_COMMIT_SHA: "othersha" })).toBe("othersha");
  });

  it("falls back to dev when nothing is set, including empty strings", () => {
    expect(resolveCommit({})).toBe("dev");
    expect(resolveCommit({ VERCEL_GIT_COMMIT_SHA: "", GIT_COMMIT_SHA: "" })).toBe("dev");
  });
});

describe("buildHealth", () => {
  it("reports status, the app version from package.json and the commit", () => {
    expect(buildHealth({ GIT_COMMIT_SHA: "abc123" })).toEqual({
      status: "ok",
      version,
      commit: "abc123",
    });
  });
});

describe("GET /api/health", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("returns 200 JSON with the SHA of the running deployment", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "0123456789abcdef0123456789abcdef01234567");
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      status: "ok",
      version,
      commit: "0123456789abcdef0123456789abcdef01234567",
    });
  });

  it("answers dev outside of a deployment", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "");
    vi.stubEnv("GIT_COMMIT_SHA", "");
    expect((await GET().json()).commit).toBe("dev");
  });

  it("is never statically cached", () => {
    expect(dynamic).toBe("force-dynamic");
  });
});
