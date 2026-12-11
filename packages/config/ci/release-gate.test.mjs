import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const script = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  ".github",
  "scripts",
  "release-gate.sh",
);

const valid = {
  ACTOR: "abdullahamir2308",
  REF: "refs/heads/main",
  TAG: "v0.1.0",
  CONFIRM: "v0.1.0",
};

function runGate(overrides = {}) {
  // Start from an empty env so nothing leaks in from the machine running the test.
  const env = { PATH: process.env.PATH ?? "", ...valid, ...overrides };
  return spawnSync("bash", [script.replaceAll("\\", "/")], { env, encoding: "utf8" });
}

describe("release gate (.github/scripts/release-gate.sh)", () => {
  it("passes for the owner, on main, with a matching confirmation", () => {
    const result = runGate();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("gate passed");
  });

  it("accepts a pre-release tag", () => {
    expect(runGate({ TAG: "v1.2.3-rc.1", CONFIRM: "v1.2.3-rc.1" }).status).toBe(0);
  });

  it("rejects anyone but the owner", () => {
    const result = runGate({ ACTOR: "someone-else" });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("only abdullahamir2308");
  });

  it("rejects runs that are not from main", () => {
    expect(runGate({ REF: "refs/heads/p1/w1.1-platform" }).status).toBe(1);
    expect(runGate({ REF: "refs/tags/v0.1.0" }).status).toBe(1);
  });

  it.each(["0.1.0", "v1", "v1.2", "latest", "v1.2.3; rm -rf /"])("rejects the tag %j", (tag) => {
    expect(runGate({ TAG: tag, CONFIRM: tag }).status).toBe(1);
  });

  it("rejects a confirmation that differs from the tag", () => {
    const result = runGate({ CONFIRM: "v0.1.1" });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("confirm must equal the tag");
  });

  it("rejects an empty confirmation and missing variables", () => {
    expect(runGate({ CONFIRM: "" }).status).toBe(1);
    expect(
      spawnSync("bash", [script.replaceAll("\\", "/")], {
        env: { PATH: process.env.PATH ?? "" },
        encoding: "utf8",
      }).status,
    ).toBe(1);
  });
});
