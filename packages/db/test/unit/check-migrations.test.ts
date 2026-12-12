import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkMigration, checkMigrationsDir, stripSql } from "../../scripts/check-migrations.mjs";

const NAME = "20270101000000_example.sql";

describe("migration lint", () => {
  it("passes additive migrations", () => {
    expect(
      checkMigration(
        NAME,
        "create table public.x (id uuid primary key);\nalter table public.x add column y int;",
      ),
    ).toEqual([]);
  });

  it("allows in-place replacements and non-destructive column changes", () => {
    expect(
      checkMigration(
        NAME,
        "create or replace function f() returns int language sql as $$ select 1 $$;\n" +
          "alter policy p on public.x using (true);\n" +
          "alter table public.x alter column y set default 1;\n" +
          "alter table public.x alter column y drop default;\n" +
          "alter table public.x alter column y drop not null;",
      ),
    ).toEqual([]);
  });

  it("flags destructive statements without a contract header", () => {
    for (const sql of [
      "drop table public.x;",
      "alter table public.x drop column y;",
      "DROP TYPE public.t;",
      "drop materialized view public.v;",
      "alter table public.x rename column a to b;",
      "truncate public.x;",
      "drop function public.f(uuid);",
      "drop policy p on public.x;",
      "drop trigger t on public.x;",
      "alter table public.x drop constraint c;",
      "drop index public.i;",
      "drop extension postgis;",
      "alter table public.x alter column y type bigint;",
      "alter table public.x alter column y set data type text;",
      'alter table public.x alter column "Y" type text;',
    ]) {
      expect(checkMigration(NAME, sql)).toHaveLength(1);
    }
  });

  it("allows destructive statements with a contract header", () => {
    expect(
      checkMigration(
        NAME,
        "-- contract: drop legacy column after 2027-02-01 release\nalter table public.x drop column y;",
      ),
    ).toEqual([]);
  });

  it("ignores words in comments, strings and function bodies", () => {
    const sql =
      "-- we never drop table x here\ncomment on table public.x is 'drop table y';\ncreate function f() returns void language sql as $$ select 1 $$;";
    expect(stripSql(sql)).not.toMatch(/drop table/i);
    expect(checkMigration(NAME, sql)).toEqual([]);
  });

  it("enforces the file naming pattern", () => {
    expect(checkMigration("add_stuff.sql", "select 1;")).toHaveLength(1);
  });

  it("the repository migrations are clean", () => {
    const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../supabase/migrations");
    expect(checkMigrationsDir(dir)).toEqual([]);
  });
});
