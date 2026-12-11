import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scanDir, scanText } from "./check-client-bundle.mjs";

const script = join(dirname(fileURLToPath(import.meta.url)), "check-client-bundle.mjs");

/** A real-shaped (but fake) JWT whose payload says role=service_role. */
function fakeServiceRoleJwt() {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256", typ: "JWT" })}.${part({ role: "service_role", ref: "abc" })}.c2lnbmF0dXJlLXBsYWNlaG9sZGVy`;
}

describe("scanText", () => {
  it("passes harmless client code", () => {
    expect(
      scanText('const url = process.env.NEXT_PUBLIC_SUPABASE_URL; fetch("/api/health")'),
    ).toEqual([]);
  });

  it("flags the env var name", () => {
    expect(scanText("process.env.SUPABASE_SERVICE_ROLE_KEY")).toContain("env-var-name");
  });

  it.each(["service_role", "service-role", "serviceRole", "SERVICE_ROLE"])("flags %s", (word) => {
    expect(scanText(`createClient(url, ${word})`)).toContain("service-role-identifier");
  });

  it("flags new-style secret keys", () => {
    expect(scanText('key="sb_secret_abcdEFGH12345678"')).toContain("secret-key-prefix");
  });

  it("flags a service-role JWT even when the word never appears in clear text", () => {
    expect(scanText(`const k="${fakeServiceRoleJwt()}"`)).toContain("service-role-jwt");
  });

  it("does not flag an anon-role JWT", () => {
    const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const anon = `${part({ alg: "HS256" })}.${part({ role: "anon", ref: "abc" })}.c2lnbmF0dXJlLXBsYWNlaG9sZGVy`;
    expect(scanText(`const k="${anon}"`)).toEqual([]);
  });
});

describe("scanDir and CLI", () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "mahol-bundle-"));
    mkdirSync(join(dir, "chunks"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("reports nothing for a clean bundle and exits 0", () => {
    writeFileSync(join(dir, "chunks", "app.js"), "console.log('hello Mahol')");
    expect(scanDir(dir)).toEqual([]);
    const result = spawnSync(process.execPath, [script, dir], { encoding: "utf8" });
    expect(result.status).toBe(0);
  });

  it("finds a leak in a nested chunk and exits 1", () => {
    writeFileSync(join(dir, "chunks", "leak.js"), "x=process.env.SUPABASE_SERVICE_ROLE_KEY");
    expect(scanDir(dir)).toHaveLength(1);
    const result = spawnSync(process.execPath, [script, dir], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("leak.js");
  });

  it("ignores binary assets", () => {
    writeFileSync(join(dir, "image.png"), "SUPABASE_SERVICE_ROLE_KEY");
    expect(scanDir(dir)).toEqual([]);
  });

  it("exits 2 when the directory is missing", () => {
    const result = spawnSync(process.execPath, [script, join(dir, "nope")], { encoding: "utf8" });
    expect(result.status).toBe(2);
  });
});
