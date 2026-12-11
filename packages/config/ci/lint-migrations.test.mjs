import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lintMigration, lintMigrationsDir } from "./lint-migrations.mjs";

const script = join(dirname(fileURLToPath(import.meta.url)), "lint-migrations.mjs");

describe("lintMigration", () => {
  it("accepts additive changes", () => {
    expect(
      lintMigration(
        "create table plans (id uuid primary key);\nalter table plans add column title text;",
      ),
    ).toEqual([]);
  });

  it("rejects drop column without a contract marker", () => {
    expect(lintMigration("alter table plans drop column old_title;")).toHaveLength(1);
  });

  it("rejects drop table without a contract marker, case-insensitively", () => {
    expect(lintMigration("DROP TABLE IF EXISTS legacy;")).toHaveLength(1);
  });

  it("accepts a drop with a contract marker", () => {
    const sql =
      "-- contract: old_title replaced by title in v0.3.0, live > 24h\nalter table plans drop column old_title;";
    expect(lintMigration(sql)).toEqual([]);
  });

  it("requires a reason after the marker", () => {
    expect(lintMigration("-- contract:\nalter table plans drop column x;")).toHaveLength(1);
  });

  it("ignores drops that only appear in comments", () => {
    expect(lintMigration("-- later: drop table legacy\n/* drop column x */\nselect 1;")).toEqual(
      [],
    );
  });

  it("does not confuse drop policy or drop trigger with drops of data", () => {
    expect(
      lintMigration("drop policy if exists p on plans;\ndrop trigger if exists t on plans;"),
    ).toEqual([]);
  });

  it("rejects create index concurrently", () => {
    expect(lintMigration("create index concurrently plans_city on plans (city_id);")).toHaveLength(
      1,
    );
  });
});

describe("lintMigrationsDir and CLI", () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "mahol-migrations-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("passes a clean directory with exit 0", () => {
    writeFileSync(join(dir, "20260101000000_init.sql"), "create table t (id int);");
    expect(lintMigrationsDir(dir)).toEqual([]);
    expect(spawnSync(process.execPath, [script, dir], { encoding: "utf8" }).status).toBe(0);
  });

  it("names the offending file and exits 1", () => {
    writeFileSync(join(dir, "20260101000000_init.sql"), "create table t (id int);");
    writeFileSync(join(dir, "20260102000000_bad.sql"), "drop table t;");
    const result = spawnSync(process.execPath, [script, dir], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("20260102000000_bad.sql");
  });

  it("skips cleanly when the directory does not exist", () => {
    const result = spawnSync(process.execPath, [script, join(dir, "missing")], {
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("skip");
  });
});
