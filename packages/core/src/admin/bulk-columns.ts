import { z } from "zod";
import { CSV_MAX_BYTES, CSV_MAX_FIELD_CHARS, CSV_MAX_ROWS, parseCsv } from "./csv";

/**
 * Columns of the ambassador bulk-create CSV (one plan per row). Header names are matched without
 * regard to case, spaces or dashes ("Starts At", "starts-at" and "starts_at" are the same).
 */
export const BULK_COLUMNS = [
  "host",
  "city",
  "category",
  "title",
  "starts_at",
  "ends_at",
  "area",
  "meeting_point",
  "maps_url",
  "capacity",
  "cost_pkr",
  "cost_note",
  "audience",
  "join_mode",
  "skill_level",
  "description",
] as const;
export type BulkColumn = (typeof BULK_COLUMNS)[number];

/** Must be present in the header (and filled in every row, except where the rule says otherwise). */
export const BULK_REQUIRED_COLUMNS = [
  "host",
  "city",
  "category",
  "title",
  "starts_at",
  "area",
  "meeting_point",
  "capacity",
  "audience",
] as const satisfies readonly BulkColumn[];

const ALIASES: Record<string, BulkColumn> = {
  host_phone: "host",
  phone: "host",
  host_email: "host",
  email: "host",
  start: "starts_at",
  starts: "starts_at",
  end: "ends_at",
  ends: "ends_at",
  cost: "cost_pkr",
  spots: "capacity",
  skill: "skill_level",
  join: "join_mode",
};

export function normalizeHeader(header: string): string {
  return header
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function columnFor(header: string): BulkColumn | null {
  const key = normalizeHeader(header);
  if ((BULK_COLUMNS as readonly string[]).includes(key)) return key as BulkColumn;
  return ALIASES[key] ?? null;
}

/** One data row as the browser and the server exchange it. Every column is present; missing cells are "". */
export const bulkRawValuesSchema = z.object(
  Object.fromEntries(
    BULK_COLUMNS.map((column) => [column, z.string().trim().max(CSV_MAX_FIELD_CHARS).default("")]),
  ) as Record<BulkColumn, z.ZodDefault<z.ZodString>>,
);
export const bulkRawRowSchema = z.object({
  row: z.number().int().min(2).max(1_000_000),
  values: bulkRawValuesSchema,
});
export type BulkRawRow = z.output<typeof bulkRawRowSchema>;

/** What a browser sends to the server for a dry run or a create: at most 200 rows. */
export const bulkSubmissionSchema = z.object({
  rows: z.array(bulkRawRowSchema).min(1).max(CSV_MAX_ROWS),
});

/**
 * Rows created per server call. Each row is one database call, so a call of this size always finishes well
 * inside the function time limit; the browser sends a bigger file as several calls in a row.
 */
export const BULK_CREATE_CHUNK = 25;

/** What the browser sends to create plans: one chunk of rows that passed the dry run. */
export const bulkCreateSubmissionSchema = z.object({
  rows: z.array(bulkRawRowSchema).min(1).max(BULK_CREATE_CHUNK),
});

/** Splits rows into chunks of at most `size`, keeping their order. */
export function chunkRows<T>(rows: readonly T[], size: number = BULK_CREATE_CHUNK): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += size) chunks.push(rows.slice(i, i + size));
  return chunks;
}

export type BulkParseError =
  | "empty"
  | "too_large"
  | "unterminated_quote"
  | "no_rows"
  | "too_many_rows"
  | "field_too_long"
  | "duplicate_column"
  | "missing_columns";

export type BulkParse =
  | { ok: true; rows: BulkRawRow[]; ignoredColumns: string[] }
  | { ok: false; error: BulkParseError; columns?: string[]; row?: number };

/** Reads the CSV text into raw rows (strings only). Checks the file shape, not the plan rules. */
export function parseBulkCsv(text: string): BulkParse {
  if (text.trim() === "") return { ok: false, error: "empty" };
  if (new TextEncoder().encode(text).length > CSV_MAX_BYTES)
    return { ok: false, error: "too_large" };

  const parsed = parseCsv(text);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const [headerRecord, ...dataRecords] = parsed.records;
  if (!headerRecord) return { ok: false, error: "empty" };

  const columnAt = new Map<number, BulkColumn>();
  const seen = new Set<BulkColumn>();
  const ignoredColumns: string[] = [];
  for (const [index, header] of headerRecord.cells.entries()) {
    const column = columnFor(header);
    if (column === null) {
      if (header.trim() !== "") ignoredColumns.push(header.trim());
      continue;
    }
    if (seen.has(column)) return { ok: false, error: "duplicate_column", columns: [column] };
    seen.add(column);
    columnAt.set(index, column);
  }
  const missing = BULK_REQUIRED_COLUMNS.filter((column) => !seen.has(column));
  if (missing.length > 0) return { ok: false, error: "missing_columns", columns: [...missing] };
  if (dataRecords.length === 0) return { ok: false, error: "no_rows" };
  if (dataRecords.length > CSV_MAX_ROWS) return { ok: false, error: "too_many_rows" };

  const rows: BulkRawRow[] = [];
  for (const record of dataRecords) {
    const values = Object.fromEntries(BULK_COLUMNS.map((column) => [column, ""])) as Record<
      BulkColumn,
      string
    >;
    for (const [index, column] of columnAt) {
      const cell = (record.cells[index] ?? "").normalize("NFC").trim();
      if (cell.length > CSV_MAX_FIELD_CHARS)
        return { ok: false, error: "field_too_long", row: record.row };
      values[column] = cell;
    }
    rows.push({ row: record.row, values });
  }
  return { ok: true, rows, ignoredColumns };
}

/** The template an ambassador downloads: the header and one example row (Lahore, sports, family). */
export function bulkTemplateRows(exampleStart: string): string[][] {
  const example: Record<BulkColumn, string> = {
    host: "+923001234567",
    city: "lahore",
    category: "sports",
    title: "Sunday morning cricket",
    starts_at: exampleStart,
    ends_at: "",
    area: "Gulberg",
    meeting_point: "Gate 2, Model Town Park",
    maps_url: "https://maps.app.goo.gl/example",
    capacity: "10",
    cost_pkr: "0",
    cost_note: "",
    audience: "family",
    join_mode: "approval",
    skill_level: "any",
    description: "Friendly match, all levels welcome.",
  };
  return [[...BULK_COLUMNS], BULK_COLUMNS.map((column) => example[column])];
}
