import { describe, expect, it } from "vitest";
import {
  BULK_COLUMNS,
  BULK_REQUIRED_COLUMNS,
  bulkRawRowSchema,
  BULK_CREATE_CHUNK,
  bulkCreateSubmissionSchema,
  bulkSubmissionSchema,
  chunkRows,
  bulkTemplateRows,
  normalizeHeader,
  parseBulkCsv,
} from "./bulk-columns";
import { toCsv } from "./csv";

const HEADER = BULK_COLUMNS.join(",");

describe("normalizeHeader", () => {
  it("ignores case, spaces and dashes", () => {
    expect(normalizeHeader(" Starts At ")).toBe("starts_at");
    expect(normalizeHeader("meeting-point")).toBe("meeting_point");
    expect(normalizeHeader("COST_PKR")).toBe("cost_pkr");
  });
});

describe("parseBulkCsv", () => {
  it("reads the template (round trip)", () => {
    const text = toCsv(bulkTemplateRows("2026-12-26 10:00"));
    const result = parseBulkCsv(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.row).toBe(2);
    expect(result.rows[0]?.values.host).toBe("+923001234567");
    expect(result.rows[0]?.values.starts_at).toBe("2026-12-26 10:00");
    expect(result.ignoredColumns).toEqual([]);
  });

  it("maps header aliases and reports unknown columns", () => {
    const text = [
      "Host Phone,City,Category,Title,Start,Area,Meeting Point,Spots,Audience,Notes",
      "03001234567,lahore,sports,Run,2026-12-26 07:00,Gulberg,Gate,8,family,hello",
    ].join("\n");
    const result = parseBulkCsv(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows[0]?.values).toMatchObject({
      host: "03001234567",
      starts_at: "2026-12-26 07:00",
      capacity: "8",
      meeting_point: "Gate",
    });
    expect(result.ignoredColumns).toEqual(["Notes"]);
  });

  it("fills columns that are not in the header with empty strings", () => {
    const required = BULK_REQUIRED_COLUMNS.join(",");
    const result = parseBulkCsv(`${required}\n${BULK_REQUIRED_COLUMNS.map(() => "x").join(",")}`);
    expect(result.ok && result.rows[0]?.values.description).toBe("");
    expect(result.ok && result.rows[0]?.values.cost_pkr).toBe("");
  });

  it("trims cells and numbers rows like a spreadsheet (header is row 1)", () => {
    const required = BULK_REQUIRED_COLUMNS.join(",");
    const line = BULK_REQUIRED_COLUMNS.map(() => "  v  ").join(",");
    const result = parseBulkCsv(`${required}\n${line}\n\n${line}`);
    expect(result.ok && result.rows.map((r) => r.row)).toEqual([2, 4]);
    expect(result.ok && result.rows[0]?.values.title).toBe("v");
  });

  it("rejects empty text, a file with only a header, and a header that misses required columns", () => {
    expect(parseBulkCsv("")).toEqual({ ok: false, error: "empty" });
    expect(parseBulkCsv("   \n")).toEqual({ ok: false, error: "empty" });
    expect(parseBulkCsv(HEADER)).toEqual({ ok: false, error: "no_rows" });
    const missing = parseBulkCsv("host,city\nx,y");
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error).toBe("missing_columns");
      expect(missing.columns).toContain("title");
      expect(missing.columns).not.toContain("host");
    }
  });

  it("rejects a repeated column, an unterminated quote, too many rows, a huge file and a huge cell", () => {
    expect(parseBulkCsv(`${HEADER},title\n`)).toMatchObject({
      ok: false,
      error: "duplicate_column",
      columns: ["title"],
    });
    expect(parseBulkCsv(`${HEADER}\n"oops`)).toEqual({ ok: false, error: "unterminated_quote" });
    const required = BULK_REQUIRED_COLUMNS.join(",");
    const line = BULK_REQUIRED_COLUMNS.map(() => "x").join(",");
    expect(parseBulkCsv([required, ...Array.from({ length: 201 }, () => line)].join("\n"))).toEqual(
      {
        ok: false,
        error: "too_many_rows",
      },
    );
    expect(parseBulkCsv([required, ...Array.from({ length: 200 }, () => line)].join("\n")).ok).toBe(
      true,
    );
    expect(parseBulkCsv("x".repeat(600 * 1024))).toEqual({ ok: false, error: "too_large" });
    const big = BULK_REQUIRED_COLUMNS.map((c) => (c === "title" ? "y".repeat(4001) : "x")).join(
      ",",
    );
    expect(parseBulkCsv(`${required}\n${big}`)).toEqual({
      ok: false,
      error: "field_too_long",
      row: 2,
    });
  });
});

describe("schemas", () => {
  it("fills missing columns with empty strings and refuses long cells", () => {
    const parsed = bulkRawRowSchema.parse({ row: 2, values: { title: "x" } });
    expect(parsed.values.host).toBe("");
    expect(
      bulkRawRowSchema.safeParse({ row: 2, values: { title: "y".repeat(4001) } }).success,
    ).toBe(false);
    expect(bulkRawRowSchema.safeParse({ row: 1, values: {} }).success).toBe(false);
  });

  it("limits a submission to 1 to 200 rows", () => {
    const row = { row: 2, values: {} };
    expect(bulkSubmissionSchema.safeParse({ rows: [] }).success).toBe(false);
    expect(bulkSubmissionSchema.safeParse({ rows: [row] }).success).toBe(true);
    expect(
      bulkSubmissionSchema.safeParse({ rows: Array.from({ length: 201 }, () => row) }).success,
    ).toBe(false);
    expect(bulkSubmissionSchema.safeParse({}).success).toBe(false);
  });

  it("limits a create call to one chunk of 25 rows", () => {
    const row = { row: 2, values: {} };
    expect(BULK_CREATE_CHUNK).toBe(25);
    expect(bulkCreateSubmissionSchema.safeParse({ rows: [row] }).success).toBe(true);
    expect(
      bulkCreateSubmissionSchema.safeParse({ rows: Array.from({ length: 25 }, () => row) }).success,
    ).toBe(true);
    expect(
      bulkCreateSubmissionSchema.safeParse({ rows: Array.from({ length: 26 }, () => row) }).success,
    ).toBe(false);
    expect(bulkCreateSubmissionSchema.safeParse({ rows: [] }).success).toBe(false);
  });
});

describe("chunkRows", () => {
  it("splits in order into chunks of at most 25", () => {
    const rows = Array.from({ length: 60 }, (_, i) => i);
    const chunks = chunkRows(rows);
    expect(chunks.map((c) => c.length)).toEqual([25, 25, 10]);
    expect(chunks.flat()).toEqual(rows);
    expect(chunkRows([])).toEqual([]);
    expect(chunkRows([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
  });
});
